export interface SLError {
  message: string
  code?: string
  status?: number
  details?: string | null
  hint?: string | null
  fields?: Record<string, string>
}

export interface SLUser {
  id: string
  email: string
  role: string
  confirmed_at: string | null
  last_sign_in_at: string | null
  banned_until?: string | null
  created_at: string
  updated_at: string
  user_metadata: Record<string, unknown>
  app_metadata: Record<string, unknown>
}

export interface SLSession {
  access_token: string
  refresh_token: string
  expires_in: number
  expires_at: number
  token_type: string
  user: SLUser
}

export interface SupportedStorage {
  getItem(key: string): string | null | Promise<string | null>
  setItem(key: string, value: string): void | Promise<void>
  removeItem(key: string): void | Promise<void>
}

export type Fetch = typeof fetch
