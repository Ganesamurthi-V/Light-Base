export type ChangeEvent = '*' | 'INSERT' | 'UPDATE' | 'DELETE'

export interface ChangePayload<T = Record<string, unknown>> {
  schema: string
  table: string
  type: Exclude<ChangeEvent, '*'>
  /** alias of `type` */
  eventType: Exclude<ChangeEvent, '*'>
  old_record: Partial<T> | null
  new_record: T | null
  /** aliases matching supabase-js */
  old: Partial<T>
  new: T | Record<string, never>
  commit_timestamp: string
  truncated?: boolean
}

export type ChannelStatus = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'CLOSED'

type Callback = (payload: ChangePayload<any>) => void

interface Binding {
  id: string
  table: string
  event: ChangeEvent
  filter?: string
  callback: Callback
}

type WebSocketCtor = new (url: string) => WebSocket

let counter = 0

export class RealtimeChannel {
  readonly bindings: Binding[] = []
  private statusCb?: (status: ChannelStatus, err?: Error) => void
  joined = false

  constructor(readonly name: string, private readonly client: RealtimeClient) {}

  /**
   * Listen to database changes:
   *   channel.on('postgres_changes', { event: 'INSERT', table: 'messages', filter: 'room_id=eq.1' }, cb)
   */
  on<T = Record<string, unknown>>(
    _type: 'postgres_changes',
    opts: { event: ChangeEvent; table: string; schema?: string; filter?: string },
    callback: (payload: ChangePayload<T>) => void,
  ): this {
    this.bindings.push({
      id: `${this.name}:${++counter}`,
      table: opts.table,
      event: opts.event,
      filter: opts.filter,
      callback: callback as Callback,
    })
    return this
  }

  subscribe(callback?: (status: ChannelStatus, err?: Error) => void): this {
    this.statusCb = callback
    this.joined = true
    this.client.join(this)
    return this
  }

  async unsubscribe(): Promise<void> {
    this.joined = false
    this.client.leave(this)
    this.statusCb?.('CLOSED')
  }

  /** @internal */
  notifyStatus(status: ChannelStatus, err?: Error): void {
    this.statusCb?.(status, err)
  }
}

export class RealtimeClient {
  private ws: WebSocket | null = null
  private channels = new Set<RealtimeChannel>()
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private attempts = 0
  private pendingAcks = new Map<string, RealtimeChannel>()
  private readonly WS: WebSocketCtor | undefined

  constructor(
    private readonly wsUrl: string,
    private readonly projectId: string,
    private readonly apikey: string,
    private readonly getToken: () => string | null,
    opts: { WebSocket?: WebSocketCtor } = {},
  ) {
    this.WS = opts.WebSocket ?? (globalThis as any).WebSocket
  }

  // ─── Channels ─────────────────────────────────────────────────────────────

  channel(name: string): RealtimeChannel
  /** Legacy form: realtime.channel('public', 'todos').on('*', cb).subscribe() */
  channel(schema: string, table: string): { on: (event: string, cb: Callback) => { subscribe: () => RealtimeChannel } }
  channel(nameOrSchema: string, table?: string): any {
    if (table === undefined) return new RealtimeChannel(nameOrSchema, this)
    return {
      on: (event: string, cb: Callback) => ({
        subscribe: () => new RealtimeChannel(`${nameOrSchema}:${table}`, this)
          .on('postgres_changes', { event: event.toUpperCase() as ChangeEvent, table }, cb)
          .subscribe(),
      }),
    }
  }

  getChannels(): RealtimeChannel[] {
    return [...this.channels]
  }

  join(channel: RealtimeChannel): void {
    this.channels.add(channel)
    if (this.ws?.readyState === 1) this.sendSubscriptions(channel)
    else this.connect()
  }

  leave(channel: RealtimeChannel): void {
    this.channels.delete(channel)
    for (const b of channel.bindings) this.send({ type: 'unsubscribe', id: b.id })
    if (this.channels.size === 0) this.disconnect()
  }

  removeAllChannels(): void {
    for (const c of [...this.channels]) c.unsubscribe()
  }

  // ─── Connection ───────────────────────────────────────────────────────────

  private url(): string {
    const p = new URLSearchParams({ project_id: this.projectId, apikey: this.apikey })
    const token = this.getToken()
    if (token) p.set('token', token)
    return `${this.wsUrl}?${p}`
  }

  private send(msg: unknown): void {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg))
  }

  private sendSubscriptions(channel: RealtimeChannel): void {
    for (const b of channel.bindings) {
      this.pendingAcks.set(b.id, channel)
      this.send({ type: 'subscribe', id: b.id, table: b.table, event: b.event, filter: b.filter })
    }
  }

  connect(): void {
    if (!this.WS) throw new Error('No WebSocket implementation found. Pass { realtime: { WebSocket } } to createClient.')
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return
    const ws = new this.WS(this.url())
    this.ws = ws

    ws.onopen = () => {
      this.attempts = 0
      for (const c of this.channels) this.sendSubscriptions(c)
      if (this.heartbeat) clearInterval(this.heartbeat)
      this.heartbeat = setInterval(() => this.send({ type: 'ping' }), 25_000)
    }

    ws.onmessage = (evt: MessageEvent) => {
      let msg: any
      try { msg = JSON.parse(typeof evt.data === 'string' ? evt.data : String(evt.data)) } catch { return }
      if (msg.type === 'subscribed') {
        const ch = this.pendingAcks.get(msg.id)
        this.pendingAcks.delete(msg.id)
        if (ch && ![...this.pendingAcks.values()].includes(ch)) ch.notifyStatus('SUBSCRIBED')
      } else if (msg.type === 'change') {
        const p = msg.payload
        const payload: ChangePayload = {
          ...p,
          eventType: p.type,
          old: p.old_record ?? {},
          new: p.new_record ?? {},
        }
        const ids = new Set<string>(msg.ids)
        for (const c of this.channels) {
          for (const b of c.bindings) if (ids.has(b.id)) b.callback(payload)
        }
      } else if (msg.type === 'error') {
        for (const c of this.channels) c.notifyStatus('CHANNEL_ERROR', new Error(msg.message))
      }
    }

    ws.onclose = () => {
      if (this.heartbeat) clearInterval(this.heartbeat)
      this.heartbeat = null
      if (this.ws !== ws) return
      this.ws = null
      if (this.channels.size === 0) return
      const delay = Math.min(30_000, 1000 * 2 ** this.attempts++)
      this.reconnectTimer = setTimeout(() => this.connect(), delay)
    }
  }

  /** Re-authenticate the socket after sign-in / token refresh / sign-out */
  setAuth(token: string | null): void {
    this.send({ type: 'access_token', token })
  }

  disconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.heartbeat) clearInterval(this.heartbeat)
    const ws = this.ws
    this.ws = null
    ws?.close()
  }
}
