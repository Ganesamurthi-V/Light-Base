// ─── Supabase-Lite JavaScript SDK ────────────────────────────────────────────
import { AuthClient } from './auth.js'
import type { AuthOptions } from './auth.js'
import { QueryBuilder } from './query.js'
import { StorageClient } from './storage.js'
import { RealtimeClient, RealtimeChannel } from './realtime.js'
import { requestJson } from './fetch.js'
import type { Fetch, SLError } from './types.js'

export * from './types.js'
export { QueryBuilder } from './query.js'
export type { QueryResponse } from './query.js'
export { AuthClient } from './auth.js'
export type { AuthChangeEvent, AuthOptions } from './auth.js'
export { StorageClient, StorageFileApi } from './storage.js'
export type { Bucket, FileObject } from './storage.js'
export { RealtimeClient, RealtimeChannel } from './realtime.js'
export type { ChangePayload, ChangeEvent, ChannelStatus } from './realtime.js'

export interface SLClientOptions {
  /** API base URL, e.g. http://localhost:3001 */
  apiUrl: string
  /** Project anon key (or a service role key on servers) */
  anonKey: string
  projectId: string
  auth?: AuthOptions
  realtime?: { WebSocket?: new (url: string) => WebSocket }
  global?: { fetch?: Fetch; headers?: Record<string, string> }
}

export class SupabaseLiteClient {
  readonly auth: AuthClient
  readonly storage: StorageClient
  readonly realtime: RealtimeClient
  readonly projectId: string
  private readonly apiUrl: string
  private readonly baseUrl: string
  private readonly anonKey: string
  private readonly fetchImpl: Fetch
  private readonly extraHeaders: Record<string, string>

  constructor(options: SLClientOptions) {
    // Accept the "project URL" form too (…/v1/projects/<id>)
    this.apiUrl = options.apiUrl.replace(/\/+$/, '').replace(/\/v1\/projects\/[^/]+$/, '')
    this.projectId = options.projectId
    this.anonKey = options.anonKey
    this.baseUrl = `${this.apiUrl}/v1/projects/${options.projectId}`
    this.fetchImpl = options.global?.fetch ?? ((...args) => fetch(...args))
    this.extraHeaders = options.global?.headers ?? {}

    const baseHeaders = { ...this.extraHeaders, apikey: this.anonKey }
    this.auth = new AuthClient(this.baseUrl, baseHeaders, this.fetchImpl, options.projectId, options.auth)
    this.storage = new StorageClient(`${this.baseUrl}/storage`, () => this.headers(), this.fetchImpl, this.apiUrl)

    const wsUrl = this.apiUrl.replace(/^http/, 'ws') + '/realtime/v1/websocket'
    this.realtime = new RealtimeClient(wsUrl, options.projectId, this.anonKey, () => this.auth.getAccessToken(), options.realtime)

    this.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'SIGNED_OUT') {
        this.realtime.setAuth(session?.access_token ?? null)
      }
    })
  }

  /** Headers for a request: apikey plus the user's access token when signed in */
  headers(): Record<string, string> {
    const h: Record<string, string> = { ...this.extraHeaders, apikey: this.anonKey }
    const token = this.auth.getAccessToken()
    if (token) h.Authorization = `Bearer ${token}`
    return h
  }

  /** Query a table or view */
  from<T = Record<string, unknown>>(table: string): QueryBuilder<T> {
    return new QueryBuilder<T>(`${this.baseUrl}/rest/v1/${encodeURIComponent(table)}`, this.headers(), this.fetchImpl)
  }

  /** Call a Postgres function */
  rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<{ data: T | null; error: SLError | null }> {
    return requestJson<T>(this.fetchImpl, `${this.baseUrl}/rest/v1/rpc/${encodeURIComponent(fn)}`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })
  }

  /** Create a realtime channel: sl.channel('room').on('postgres_changes', {...}, cb).subscribe() */
  channel(name: string): RealtimeChannel {
    return this.realtime.channel(name)
  }

  removeChannel(channel: RealtimeChannel): Promise<void> {
    return channel.unsubscribe()
  }
}

/**
 * Create a client.
 *
 *   const sl = createClient('http://localhost:3001', '<anon key>', { projectId: '<project id>' })
 */
export function createClient(
  apiUrl: string,
  anonKey: string,
  options: { projectId: string } & Omit<SLClientOptions, 'apiUrl' | 'anonKey' | 'projectId'>,
): SupabaseLiteClient {
  return new SupabaseLiteClient({ apiUrl, anonKey, ...options })
}
