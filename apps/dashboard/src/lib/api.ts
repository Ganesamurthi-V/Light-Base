// Central API client for dashboard — calls the platform (non-project) endpoints

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'

function getToken(): string | null {
  if (typeof window === 'undefined') return null
  return localStorage.getItem('sl_platform_token')
}

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> ?? {}),
  }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${API_URL}${path}`, { ...options, headers })

  if (res.status === 204) return undefined as T

  const data = await res.json()
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Unknown error', data.code)
  return data
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

// ─── Platform Auth ────────────────────────────────────────────────────────────

export const platformAuth = {
  register: (email: string, password: string) =>
    request<{ token: string; user: PlatformUser }>('/platform/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: PlatformUser }>('/platform/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<PlatformUser>('/platform/auth/me'),
}

// ─── Projects ─────────────────────────────────────────────────────────────────

export const projectsApi = {
  list: () => request<Project[]>('/platform/projects'),
  get: (id: string) => request<Project>(`/platform/projects/${id}`),
  create: (name: string) =>
    request<Project>('/platform/projects', { method: 'POST', body: JSON.stringify({ name }) }),
  update: (id: string, name: string) =>
    request<Project>(`/platform/projects/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  delete: (id: string) =>
    request<void>(`/platform/projects/${id}`, { method: 'DELETE' }),
  rotateKeys: (id: string) =>
    request<Project>(`/platform/projects/${id}/rotate-keys`, { method: 'POST' }),
}

// ─── SQL Editor ───────────────────────────────────────────────────────────────

export const sqlApi = {
  execute: (projectId: string, query: string) =>
    request<SqlResult>(`/platform/projects/${projectId}/sql`, {
      method: 'POST',
      body: JSON.stringify({ query }),
    }),
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PlatformUser {
  id: string
  email: string
  role: string
  created_at: string
}

export interface Project {
  id: string
  name: string
  owner_id: string
  db_schema: string
  anon_key: string
  service_role_key: string
  created_at: string
  updated_at: string
}

export interface SqlResult {
  rows: Record<string, unknown>[]
  rowCount: number
  command: string
  duration_ms: number
  error?: string
  detail?: string
}

export { API_URL }
