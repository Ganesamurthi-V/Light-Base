// Dashboard API client.
// - /platform calls authenticate with the HttpOnly session cookie set at login
//   (never readable from scripts), so every call is sent with credentials.
// - Project APIs (/v1) are called with the project's service key, which the
//   dashboard receives when it loads a project the user owns.
import type {
  ApiKeyRow, AuthSettings, AuthUser, Bucket, ColumnSpec, DatabaseInfo, DbFunction, Overview, PlatformUser, Policy,
  Project, RequestLog, SqlResult, StorageObject, Table, TableDetail,
} from './types'

export * from './types'

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/+$/, '')

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public body?: any) {
    super(message)
    this.name = 'ApiError'
  }
}

/** Service keys of projects loaded in this tab, used for /v1 calls */
const projectKeys = new Map<string, string>()

function remember<T extends Project | Project[]>(p: T): T {
  for (const proj of Array.isArray(p) ? p : [p]) projectKeys.set(proj.id, proj.service_role_key)
  return p
}

function serviceKeyFor(path: string): string | undefined {
  const m = path.match(/^\/v1\/projects\/([^/]+)\//)
  return m ? projectKeys.get(m[1]) : undefined
}

interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  raw?: BodyInit
  /** return { data, headers } instead of data */
  withHeaders?: boolean
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) }
  const platform = path.startsWith('/platform')
  const key = serviceKeyFor(path)
  if (key) headers.apikey = key
  let body: BodyInit | undefined = opts.raw
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }

  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: opts.method ?? 'GET', headers, body, credentials: platform ? 'include' : 'omit',
    })
  } catch {
    throw new ApiError(0, `Cannot reach the API at ${API_URL}`)
  }

  // Session expired or revoked: back to the login page
  if (res.status === 401 && platform && !path.startsWith('/platform/auth/') && typeof window !== 'undefined') {
    window.location.href = '/login'
  }

  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error ?? data?.message ?? res.statusText ?? 'Request failed', data?.code, data)
  }
  if (opts.withHeaders) return { data, headers: res.headers } as T
  return data as T
}

// ─── Platform auth ────────────────────────────────────────────────────────────

export const platformAuth = {
  status: () => request<{ signup_enabled: boolean; has_users: boolean }>('/platform/auth/status'),
  register: (email: string, password: string) =>
    request<{ user: PlatformUser }>('/platform/auth/register', { method: 'POST', body: { email, password } }),
  login: (email: string, password: string) =>
    request<{ user: PlatformUser }>('/platform/auth/login', { method: 'POST', body: { email, password } }),
  logout: (scope: 'local' | 'global' = 'local') =>
    request<void>('/platform/auth/logout', { method: 'POST', body: { scope } }),
  me: () => request<PlatformUser>('/platform/auth/me'),
  changePassword: (current_password: string, new_password: string) =>
    request('/platform/auth/password', { method: 'POST', body: { current_password, new_password } }),
}

// ─── Projects ─────────────────────────────────────────────────────────────────

export const projectsApi = {
  list: () => request<Project[]>('/platform/projects').then(remember),
  get: (id: string) => request<Project>(`/platform/projects/${id}`).then(remember),
  create: (name: string) => request<Project>('/platform/projects', { method: 'POST', body: { name } }).then(remember),
  update: (id: string, patch: { name?: string; auth_settings?: Partial<AuthSettings> }) =>
    request<Project>(`/platform/projects/${id}`, { method: 'PATCH', body: patch }),
  delete: (id: string) => request<void>(`/platform/projects/${id}`, { method: 'DELETE' }),
  rotateKeys: (id: string) => request<Project>(`/platform/projects/${id}/rotate-keys`, { method: 'POST' }).then(remember),
}

// ─── Project administration ──────────────────────────────────────────────────

export function adminApi(projectId: string) {
  const base = `/platform/projects/${projectId}`
  const t = (table: string) => `${base}/tables/${encodeURIComponent(table)}`
  return {
    overview: () => request<Overview>(`${base}/overview`),
    sql: (query: string) => request<SqlResult>(`${base}/sql`, { method: 'POST', body: { query } }),

    tables: () => request<Table[]>(`${base}/tables`),
    table: (name: string) => request<TableDetail>(t(name)),
    createTable: (spec: { name: string; comment?: string | null; columns: ColumnSpec[]; enable_rls?: boolean; enable_realtime?: boolean }) =>
      request<{ name: string; sql: string }>(`${base}/tables`, { method: 'POST', body: spec }),
    updateTable: (name: string, patch: { name?: string; comment?: string | null; rls_enabled?: boolean; realtime_enabled?: boolean }) =>
      request(t(name), { method: 'PATCH', body: patch }),
    dropTable: (name: string, cascade = false) => request(`${t(name)}${cascade ? '?cascade=true' : ''}`, { method: 'DELETE' }),
    addColumn: (table: string, spec: ColumnSpec) => request(`${t(table)}/columns`, { method: 'POST', body: spec }),
    alterColumn: (table: string, column: string, patch: { name?: string; type?: string; nullable?: boolean; default?: string | null }) =>
      request(`${t(table)}/columns/${encodeURIComponent(column)}`, { method: 'PATCH', body: patch }),
    dropColumn: (table: string, column: string) => request(`${t(table)}/columns/${encodeURIComponent(column)}`, { method: 'DELETE' }),

    policies: () => request<{ tables: { name: string; rls_enabled: boolean }[]; policies: Policy[] }>(`${base}/policies`),
    createPolicy: (spec: { table: string; name: string; command: string; roles: string[]; permissive?: boolean; using?: string | null; check?: string | null }) =>
      request<{ sql: string }>(`${base}/policies`, { method: 'POST', body: spec }),
    dropPolicy: (table: string, name: string) =>
      request(`${base}/policies/${encodeURIComponent(table)}/${encodeURIComponent(name)}`, { method: 'DELETE' }),

    functions: () => request<DbFunction[]>(`${base}/functions`),
    realtime: () => request<{ connections: number; subscriptions: number; tables: { name: string; realtime_enabled: boolean; rls_enabled: boolean }[] }>(`${base}/realtime`),

    logs: (q: Record<string, string | number | undefined>) => {
      const p = new URLSearchParams()
      for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v))
      return request<{ logs: RequestLog[]; total: number }>(`${base}/logs?${p}`)
    },
    clearLogs: () => request(`${base}/logs`, { method: 'DELETE' }),

    apiKeys: () => request<ApiKeyRow[]>(`${base}/api-keys`),
    createApiKey: (name: string, role: 'anon' | 'service_role') =>
      request<ApiKeyRow & { key: string }>(`${base}/api-keys`, { method: 'POST', body: { name, role } }),
    revokeApiKey: (id: string) => request(`${base}/api-keys/${id}`, { method: 'DELETE' }),

    database: () => request<DatabaseInfo>(`${base}/database`),
    resetDbPassword: () => request<DatabaseInfo>(`${base}/database/reset-password`, { method: 'POST' }),
  }
}

// ─── Project REST API (table editor) ─────────────────────────────────────────

export function restApi(projectId: string) {
  const base = `/v1/projects/${projectId}/rest/v1`
  const url = (table: string, params?: URLSearchParams) =>
    `${base}/${encodeURIComponent(table)}${params && params.toString() ? `?${params}` : ''}`
  return {
    async select(table: string, params: URLSearchParams): Promise<{ rows: Record<string, unknown>[]; count: number | null }> {
      const { data, headers } = await request<{ data: Record<string, unknown>[]; headers: Headers }>(url(table, params), {
        headers: { Prefer: 'count=exact' }, withHeaders: true,
      })
      const total = headers.get('content-range')?.split('/')[1]
      return { rows: data, count: total && total !== '*' ? Number(total) : null }
    },
    insert: (table: string, row: Record<string, unknown>) =>
      request<Record<string, unknown>>(url(table), { method: 'POST', body: row }),
    update: (table: string, match: URLSearchParams, patch: Record<string, unknown>) =>
      request<Record<string, unknown>[]>(url(table, match), { method: 'PATCH', body: patch }),
    remove: (table: string, match: URLSearchParams) =>
      request<{ count: number }>(url(table, match), { method: 'DELETE' }),
  }
}

// ─── Project auth admin ──────────────────────────────────────────────────────

export function authAdminApi(projectId: string) {
  const base = `/v1/projects/${projectId}/auth/admin/users`
  return {
    list: (q: { limit?: number; offset?: number; search?: string }) => {
      const p = new URLSearchParams()
      if (q.limit) p.set('limit', String(q.limit))
      if (q.offset) p.set('offset', String(q.offset))
      if (q.search) p.set('search', q.search)
      return request<{ users: AuthUser[]; total: number }>(`${base}?${p}`)
    },
    create: (body: { email: string; password?: string; email_confirm?: boolean; user_metadata?: Record<string, unknown> }) =>
      request<AuthUser>(base, { method: 'POST', body }),
    update: (id: string, body: Record<string, unknown>) => request<AuthUser>(`${base}/${id}`, { method: 'PUT', body }),
    remove: (id: string) => request(`${base}/${id}`, { method: 'DELETE' }),
  }
}

// ─── Storage ──────────────────────────────────────────────────────────────────

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/')

export function storageApi(projectId: string) {
  const base = `/v1/projects/${projectId}/storage`
  return {
    buckets: () => request<Bucket[]>(`${base}/buckets`),
    createBucket: (body: { name: string; public: boolean; file_size_limit?: number | null; allowed_mime_types?: string[] | null }) =>
      request<Bucket>(`${base}/buckets`, { method: 'POST', body }),
    updateBucket: (id: string, body: { public?: boolean; file_size_limit?: number | null; allowed_mime_types?: string[] | null }) =>
      request<Bucket>(`${base}/buckets/${id}`, { method: 'PUT', body }),
    emptyBucket: (id: string) => request(`${base}/buckets/${id}/empty`, { method: 'POST' }),
    deleteBucket: (id: string) => request(`${base}/buckets/${id}`, { method: 'DELETE' }),
    list: (bucket: string, prefix: string, search?: string) =>
      request<{ prefix: string; folders: string[]; objects: StorageObject[] }>(`${base}/list/${bucket}`, {
        method: 'POST', body: { prefix, limit: 1000, search: search || undefined },
      }),
    upload: (bucket: string, path: string, file: File) =>
      request<StorageObject>(`${base}/object/${bucket}/${encodePath(path)}`, {
        method: 'POST', raw: file, headers: { 'Content-Type': file.type || 'application/octet-stream', 'x-upsert': 'true' },
      }),
    remove: (bucket: string, paths: string[]) =>
      request<StorageObject[]>(`${base}/object/${bucket}`, { method: 'DELETE', body: { prefixes: paths } }),
    move: (bucket: string, from: string, to: string) =>
      request(`${base}/object/move`, { method: 'POST', body: { bucketId: bucket, sourceKey: from, destinationKey: to } }),
    sign: (bucket: string, path: string, expiresIn: number) =>
      request<{ signedUrl: string }>(`${base}/object/sign/${bucket}/${encodePath(path)}`, { method: 'POST', body: { expiresIn } }),
    publicUrl: (bucket: string, path: string) => `${API_URL}${base}/object/public/${bucket}/${encodePath(path)}`,
    async download(bucket: string, path: string): Promise<Blob> {
      const res = await fetch(`${API_URL}${base}/object/${bucket}/${encodePath(path)}`, {
        headers: { apikey: projectKeys.get(projectId) ?? '' },
      })
      if (!res.ok) throw new ApiError(res.status, 'Download failed')
      return res.blob()
    },
  }
}
