import type { Fetch, SLError, SLSession, SLUser, SupportedStorage } from './types.js'
import { requestJson } from './fetch.js'

export type AuthChangeEvent =
  | 'INITIAL_SESSION' | 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'USER_UPDATED' | 'PASSWORD_RECOVERY'

type AuthListener = (event: AuthChangeEvent, session: SLSession | null) => void

export interface AuthOptions {
  /** Persist the session (localStorage in browsers). Default: true in browsers */
  persistSession?: boolean
  /** Refresh the access token shortly before it expires. Default: true */
  autoRefreshToken?: boolean
  /** Read a session from the URL fragment after email links. Default: true in browsers */
  detectSessionInUrl?: boolean
  storage?: SupportedStorage
  storageKey?: string
}

class MemoryStorage implements SupportedStorage {
  private m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
}

const isBrowser = () => typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'

type AuthResult<T> = { data: T; error: SLError | null }

export class AuthClient {
  private session: SLSession | null = null
  private listeners = new Set<AuthListener>()
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private refreshing: Promise<AuthResult<{ session: SLSession | null }>> | null = null
  private readonly storage: SupportedStorage
  private readonly storageKey: string
  private readonly persist: boolean
  private readonly autoRefresh: boolean
  /** Resolves once the stored session (or URL session) has been loaded */
  readonly initialized: Promise<void>

  constructor(
    private readonly url: string,
    private readonly headers: Record<string, string>,
    private readonly fetchImpl: Fetch,
    projectId: string,
    opts: AuthOptions = {},
  ) {
    this.persist = opts.persistSession ?? isBrowser()
    this.autoRefresh = opts.autoRefreshToken ?? true
    this.storage = opts.storage ?? (isBrowser() ? window.localStorage : new MemoryStorage())
    this.storageKey = opts.storageKey ?? `sl-${projectId}-auth`
    this.initialized = this.initialize(opts.detectSessionInUrl ?? isBrowser())
  }

  // ─── Session plumbing ─────────────────────────────────────────────────────

  private async initialize(detectInUrl: boolean): Promise<void> {
    if (detectInUrl && typeof window !== 'undefined' && window.location?.hash.includes('access_token=')) {
      const params = new URLSearchParams(window.location.hash.slice(1))
      const access = params.get('access_token')
      const refresh = params.get('refresh_token')
      if (access && refresh) {
        const { data } = await this.fetchUser(access)
        if (data) {
          await this.saveSession({
            access_token: access,
            refresh_token: refresh,
            expires_in: Number(params.get('expires_in') ?? 3600),
            expires_at: Number(params.get('expires_at') ?? Math.floor(Date.now() / 1000) + 3600),
            token_type: 'bearer',
            user: data,
          }, params.get('type') === 'recovery' ? 'PASSWORD_RECOVERY' : 'SIGNED_IN')
          history.replaceState(null, '', window.location.pathname + window.location.search)
          return
        }
      }
    }

    if (this.persist) {
      try {
        const raw = await this.storage.getItem(this.storageKey)
        if (raw) {
          const stored = JSON.parse(raw) as SLSession
          if (stored.expires_at * 1000 > Date.now() + 10_000) {
            this.session = stored
            this.scheduleRefresh()
          } else if (stored.refresh_token) {
            this.session = stored
            await this.refreshSession()
          }
        }
      } catch { /* ignore corrupt storage */ }
    }
    this.emit('INITIAL_SESSION')
  }

  private emit(event: AuthChangeEvent): void {
    for (const l of this.listeners) {
      try { l(event, this.session) } catch (e) { console.error(e) }
    }
  }

  private async saveSession(session: SLSession | null, event?: AuthChangeEvent): Promise<void> {
    this.session = session
    if (this.persist) {
      if (session) await this.storage.setItem(this.storageKey, JSON.stringify(session))
      else await this.storage.removeItem(this.storageKey)
    }
    this.scheduleRefresh()
    if (event) this.emit(event)
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.refreshTimer = null
    if (!this.autoRefresh || !this.session) return
    const ms = this.session.expires_at * 1000 - Date.now() - 60_000
    this.refreshTimer = setTimeout(() => { this.refreshSession() }, Math.max(ms, 1_000))
    // don't keep Node processes alive just for token refresh
    ;(this.refreshTimer as any)?.unref?.()
  }

  private authHeaders(token?: string): Record<string, string> {
    const h: Record<string, string> = { ...this.headers, 'Content-Type': 'application/json' }
    const t = token ?? this.session?.access_token
    if (t) h.Authorization = `Bearer ${t}`
    return h
  }

  private post<T>(path: string, body: unknown, token?: string) {
    return requestJson<T>(this.fetchImpl, `${this.url}/auth${path}`, {
      method: 'POST', headers: this.authHeaders(token), body: JSON.stringify(body),
    })
  }

  private fetchUser(token: string) {
    return requestJson<SLUser>(this.fetchImpl, `${this.url}/auth/user`, { method: 'GET', headers: this.authHeaders(token) })
  }

  /** Current access token, if signed in */
  getAccessToken(): string | null {
    return this.session?.access_token ?? null
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  onAuthStateChange(callback: AuthListener) {
    this.listeners.add(callback)
    return { data: { subscription: { unsubscribe: () => { this.listeners.delete(callback) } } } }
  }

  async signUp(
    emailOrCreds: string | { email: string; password: string; options?: { data?: Record<string, unknown>; redirectTo?: string } },
    password?: string,
    options?: { data?: Record<string, unknown>; redirectTo?: string },
  ): Promise<AuthResult<{ user: SLUser | null; session: SLSession | null }>> {
    const creds = typeof emailOrCreds === 'string'
      ? { email: emailOrCreds, password: password ?? '', options }
      : emailOrCreds
    const { data, error } = await this.post<any>('/signup', {
      email: creds.email, password: creds.password, data: creds.options?.data, redirect_to: creds.options?.redirectTo,
    })
    if (error) return { data: { user: null, session: null }, error }
    if (data?.access_token) {
      await this.saveSession(data, 'SIGNED_IN')
      return { data: { user: data.user, session: data }, error: null }
    }
    return { data: { user: data?.user ?? null, session: null }, error: null }
  }

  async signInWithPassword(
    emailOrCreds: string | { email: string; password: string },
    password?: string,
  ): Promise<AuthResult<{ user: SLUser | null; session: SLSession | null }>> {
    const creds = typeof emailOrCreds === 'string' ? { email: emailOrCreds, password: password ?? '' } : emailOrCreds
    const { data, error } = await this.post<SLSession>('/token?grant_type=password', creds)
    if (error || !data) return { data: { user: null, session: null }, error }
    await this.saveSession(data, 'SIGNED_IN')
    return { data: { user: data.user, session: data }, error: null }
  }

  async signOut(opts: { scope?: 'local' | 'global' } = {}): Promise<{ error: SLError | null }> {
    const s = this.session
    let error: SLError | null = null
    if (s) {
      const r = await this.post('/logout', { refresh_token: s.refresh_token, scope: opts.scope ?? 'local' }, s.access_token)
      error = r.error
    }
    await this.saveSession(null, 'SIGNED_OUT')
    return { error }
  }

  async getSession(): Promise<AuthResult<{ session: SLSession | null }>> {
    await this.initialized
    if (this.session && this.session.expires_at * 1000 < Date.now() + 10_000) {
      return this.refreshSession()
    }
    return { data: { session: this.session }, error: null }
  }

  async getUser(): Promise<AuthResult<{ user: SLUser | null }>> {
    await this.initialized
    if (!this.session) return { data: { user: null }, error: null }
    const { data, error } = await this.fetchUser(this.session.access_token)
    return { data: { user: data }, error }
  }

  async refreshSession(): Promise<AuthResult<{ session: SLSession | null }>> {
    if (this.refreshing) return this.refreshing
    const current = this.session
    if (!current) return { data: { session: null }, error: { message: 'No session' } }
    this.refreshing = (async () => {
      const { data, error } = await this.post<SLSession>('/token?grant_type=refresh_token', { refresh_token: current.refresh_token }, '')
      if (error || !data) {
        // Only drop the session when the server rejected the token (not on network errors)
        if (error?.status && error.status >= 400 && error.status < 500) await this.saveSession(null, 'SIGNED_OUT')
        return { data: { session: null }, error }
      }
      await this.saveSession(data, 'TOKEN_REFRESHED')
      return { data: { session: data }, error: null }
    })()
    try {
      return await this.refreshing
    } finally {
      this.refreshing = null
    }
  }

  /** Use a session obtained elsewhere (e.g. from a server) */
  async setSession(session: { access_token: string; refresh_token: string }): Promise<AuthResult<{ session: SLSession | null }>> {
    const { data, error } = await this.fetchUser(session.access_token)
    if (error || !data) return { data: { session: null }, error }
    let exp = Math.floor(Date.now() / 1000) + 3600
    try {
      exp = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp ?? exp
    } catch { /* keep default */ }
    const full: SLSession = {
      ...session, token_type: 'bearer', expires_at: exp, expires_in: exp - Math.floor(Date.now() / 1000), user: data,
    }
    await this.saveSession(full, 'SIGNED_IN')
    return { data: { session: full }, error: null }
  }

  async updateUser(attrs: { email?: string; password?: string; data?: Record<string, unknown> }): Promise<AuthResult<{ user: SLUser | null }>> {
    if (!this.session) return { data: { user: null }, error: { message: 'Not signed in' } }
    const { data, error } = await requestJson<SLUser>(this.fetchImpl, `${this.url}/auth/user`, {
      method: 'PUT', headers: this.authHeaders(), body: JSON.stringify(attrs),
    })
    if (data && this.session) await this.saveSession({ ...this.session, user: data }, 'USER_UPDATED')
    return { data: { user: data }, error }
  }

  async resetPasswordForEmail(email: string, opts: { redirectTo?: string } = {}): Promise<{ error: SLError | null }> {
    const { error } = await this.post('/recover', { email, redirect_to: opts.redirectTo }, '')
    return { error }
  }

  async resend(email: string, opts: { redirectTo?: string } = {}): Promise<{ error: SLError | null }> {
    const { error } = await this.post('/resend', { email, redirect_to: opts.redirectTo }, '')
    return { error }
  }

  /** Exchange a confirmation / recovery token for a session */
  async verifyOtp(params: { type: 'signup' | 'recovery'; token: string }): Promise<AuthResult<{ session: SLSession | null }>> {
    const { data, error } = await this.post<SLSession>('/verify', params, '')
    if (error || !data) return { data: { session: null }, error }
    await this.saveSession(data, params.type === 'recovery' ? 'PASSWORD_RECOVERY' : 'SIGNED_IN')
    return { data: { session: data }, error: null }
  }

  /** Stop timers (useful in tests / server code) */
  dispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.listeners.clear()
  }
}
