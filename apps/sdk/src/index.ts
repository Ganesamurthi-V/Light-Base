// ─── Supabase-Lite JavaScript SDK ────────────────────────────────────────────

export interface SLClientOptions {
  projectId: string
  apiUrl: string
  anonKey: string
}

export interface SLSession {
  access_token: string
  refresh_token: string
  expires_in: number
  token_type: string
  user: SLUser
}

export interface SLUser {
  id: string
  email: string
  role: string
  confirmed_at: string | null
  created_at: string
  updated_at: string
  user_metadata: Record<string, unknown>
}

// ─── Query Builder ────────────────────────────────────────────────────────────

export class QueryBuilder<T = Record<string, unknown>> {
  private _filters: string[] = []
  private _select: string = '*'
  private _order: string[] = []
  private _limit?: number
  private _offset?: number
  private _single = false

  constructor(
    private readonly url: string,
    private readonly headers: Record<string, string>,
    private readonly table: string
  ) {}

  select(columns: string): this {
    this._select = columns
    return this
  }

  eq(column: string, value: unknown): this {
    this._filters.push(`${column}=eq.${value}`)
    return this
  }

  neq(column: string, value: unknown): this {
    this._filters.push(`${column}=neq.${value}`)
    return this
  }

  gt(column: string, value: unknown): this {
    this._filters.push(`${column}=gt.${value}`)
    return this
  }

  gte(column: string, value: unknown): this {
    this._filters.push(`${column}=gte.${value}`)
    return this
  }

  lt(column: string, value: unknown): this {
    this._filters.push(`${column}=lt.${value}`)
    return this
  }

  lte(column: string, value: unknown): this {
    this._filters.push(`${column}=lte.${value}`)
    return this
  }

  like(column: string, pattern: string): this {
    this._filters.push(`${column}=like.${pattern}`)
    return this
  }

  ilike(column: string, pattern: string): this {
    this._filters.push(`${column}=ilike.${pattern}`)
    return this
  }

  in(column: string, values: unknown[]): this {
    this._filters.push(`${column}=in.(${values.join(',')})`)
    return this
  }

  is(column: string, value: null | boolean): this {
    this._filters.push(`${column}=is.${value}`)
    return this
  }

  order(column: string, options?: { ascending?: boolean }): this {
    const dir = options?.ascending === false ? 'desc' : 'asc'
    this._order.push(`${column}.${dir}`)
    return this
  }

  limit(count: number): this {
    this._limit = count
    return this
  }

  range(from: number, to: number): this {
    this._offset = from
    this._limit = to - from + 1
    return this
  }

  single(): this {
    this._single = true
    return this
  }

  private buildUrl(method: 'GET' | 'DELETE'): string {
    const base = `${this.url}/rest/v1/${this.table}`
    const params = new URLSearchParams()

    if (this._select !== '*') params.set('select', this._select)
    for (const f of this._filters) {
      const [col, val] = f.split('=')
      params.set(col, val)
    }
    if (this._order.length) params.set('order', this._order.join(','))
    if (this._limit != null) params.set('limit', String(this._limit))
    if (this._offset != null) params.set('offset', String(this._offset))
    if (this._single) params.set('single', 'true')

    const qs = params.toString()
    return qs ? `${base}?${qs}` : base
  }

  async then<TResult>(
    resolve: (value: { data: T[] | T | null; error: SLError | null }) => TResult
  ): Promise<TResult> {
    try {
      const url = this.buildUrl('GET')
      const res = await fetch(url, { headers: this.headers })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }))
        return resolve({ data: null, error: err })
      }
      const data = await res.json()
      return resolve({ data, error: null })
    } catch (e) {
      return resolve({ data: null, error: { message: String(e) } as SLError })
    }
  }

  // For insert/update/delete
  async insert(values: Partial<T> | Partial<T>[]): Promise<{ data: T | T[] | null; error: SLError | null }> {
    try {
      const res = await fetch(`${this.url}/rest/v1/${this.table}`, {
        method: 'POST',
        headers: { ...this.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      if (!res.ok) return { data: null, error: await res.json() }
      return { data: await res.json(), error: null }
    } catch (e) {
      return { data: null, error: { message: String(e) } as SLError }
    }
  }

  async update(values: Partial<T>): Promise<{ data: T[] | null; error: SLError | null }> {
    try {
      const params = new URLSearchParams()
      for (const f of this._filters) {
        const [col, val] = f.split('=')
        params.set(col, val)
      }
      const url = `${this.url}/rest/v1/${this.table}?${params}`
      const res = await fetch(url, {
        method: 'PATCH',
        headers: { ...this.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      if (!res.ok) return { data: null, error: await res.json() }
      return { data: await res.json(), error: null }
    } catch (e) {
      return { data: null, error: { message: String(e) } as SLError }
    }
  }

  async delete(): Promise<{ data: { count: number } | null; error: SLError | null }> {
    try {
      const params = new URLSearchParams()
      for (const f of this._filters) {
        const [col, val] = f.split('=')
        params.set(col, val)
      }
      const url = `${this.url}/rest/v1/${this.table}?${params}`
      const res = await fetch(url, { method: 'DELETE', headers: this.headers })
      if (!res.ok) return { data: null, error: await res.json() }
      return { data: await res.json(), error: null }
    } catch (e) {
      return { data: null, error: { message: String(e) } as SLError }
    }
  }
}

// ─── Auth Client ──────────────────────────────────────────────────────────────

export class AuthClient {
  private session: SLSession | null = null

  constructor(private readonly url: string, private readonly headers: Record<string, string>) {}

  async signUp(email: string, password: string, options?: { data?: Record<string, unknown> }) {
    const res = await fetch(`${this.url}/auth/signup`, {
      method: 'POST',
      headers: { ...this.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, data: options?.data }),
    })
    const data = await res.json()
    if (!res.ok) return { data: null, error: data }
    this.session = data
    return { data, error: null }
  }

  async signInWithPassword(email: string, password: string) {
    const res = await fetch(`${this.url}/auth/token`, {
      method: 'POST',
      headers: { ...this.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'password', email, password }),
    })
    const data = await res.json()
    if (!res.ok) return { data: null, error: data }
    this.session = data
    return { data, error: null }
  }

  async signOut() {
    if (!this.session?.refresh_token) return
    await fetch(`${this.url}/auth/logout`, {
      method: 'POST',
      headers: { ...this.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: this.session.refresh_token }),
    })
    this.session = null
  }

  async getUser() {
    if (!this.session) return { data: { user: null }, error: null }
    const res = await fetch(`${this.url}/auth/user`, {
      headers: { ...this.headers, Authorization: `Bearer ${this.session.access_token}` },
    })
    const data = await res.json()
    if (!res.ok) return { data: { user: null }, error: data }
    return { data: { user: data }, error: null }
  }

  getSession() {
    return { data: { session: this.session }, error: null }
  }

  getAccessToken(): string | null {
    return this.session?.access_token ?? null
  }
}

// ─── Realtime Client ──────────────────────────────────────────────────────────

type RealtimeCallback = (payload: unknown) => void

export class RealtimeClient {
  private ws: WebSocket | null = null
  private subscriptions = new Map<string, RealtimeCallback[]>()
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly wsUrl: string,
    private readonly projectId: string,
    private readonly getToken: () => string | null
  ) {}

  channel(schema: string, table: string): {
    on: (event: string, cb: RealtimeCallback) => { subscribe: () => void }
  } {
    const key = `${schema}:${table}`
    return {
      on: (_event, cb) => ({
        subscribe: () => {
          if (!this.subscriptions.has(key)) this.subscriptions.set(key, [])
          this.subscriptions.get(key)!.push(cb)
          this.ensureConnected(schema, table)
        },
      }),
    }
  }

  private ensureConnected(schema: string, table: string): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.subscribe(schema, table)
      return
    }

    const token = this.getToken()
    const url = `${this.wsUrl}?project_id=${this.projectId}&apikey=${token ?? ''}`
    this.ws = new WebSocket(url)

    this.ws.onopen = () => {
      this.subscribe(schema, table)
    }

    this.ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data)
        if (msg.type === 'broadcast') {
          const key = `${msg.payload.schema}:${msg.payload.table}`
          const cbs = this.subscriptions.get(key) ?? []
          cbs.forEach(cb => cb(msg.payload))
        }
      } catch {}
    }

    this.ws.onclose = () => {
      this.reconnectTimer = setTimeout(() => this.ensureConnected(schema, table), 3000)
    }
  }

  private subscribe(schema: string, table: string): void {
    this.ws?.send(JSON.stringify({ type: 'subscribe', schema, table }))
  }

  disconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.ws?.close()
    this.ws = null
  }
}

// ─── Error types ──────────────────────────────────────────────────────────────

export interface SLError {
  message: string
  code?: string
  fields?: Record<string, string>
}

// ─── Main Client ──────────────────────────────────────────────────────────────

export class SupabaseLiteClient {
  readonly auth: AuthClient
  readonly realtime: RealtimeClient
  private readonly baseUrl: string
  private readonly headers: Record<string, string>

  constructor(options: SLClientOptions) {
    this.baseUrl = `${options.apiUrl}/v1/projects/${options.projectId}`
    this.headers = { apikey: options.anonKey }
    this.auth = new AuthClient(this.baseUrl, this.headers)

    const wsUrl = options.apiUrl
      .replace(/^http/, 'ws')
      .concat('/realtime/v1/websocket')

    this.realtime = new RealtimeClient(wsUrl, options.projectId, () => this.auth.getAccessToken())
  }

  from<T = Record<string, unknown>>(table: string): QueryBuilder<T> {
    const token = this.auth.getAccessToken()
    const headers: Record<string, string> = { ...this.headers }
    if (token) headers['Authorization'] = `Bearer ${token}`
    return new QueryBuilder<T>(this.baseUrl, headers, table)
  }
}

export function createClient(apiUrl: string, anonKey: string, options: { projectId: string }): SupabaseLiteClient {
  return new SupabaseLiteClient({ apiUrl, anonKey, projectId: options.projectId })
}
