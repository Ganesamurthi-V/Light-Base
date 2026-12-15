// ─── Auth Types ───────────────────────────────────────────────────────────────

export type RequestRole = 'anon' | 'authenticated' | 'service_role'

export interface JWTPayload {
  sub: string        // user id
  email: string
  role: string
  project_id: string
  type?: 'access'
  iat: number
  exp: number
}

export interface UserRecord {
  id: string
  project_id: string
  email: string
  password_hash: string | null
  role: string
  confirmed_at: string | null
  last_sign_in_at: string | null
  banned_until: string | null
  created_at: string
  updated_at: string
  raw_user_meta_data: Record<string, unknown>
  raw_app_meta_data: Record<string, unknown>
}

export interface AuthSession {
  access_token: string
  refresh_token: string
  expires_in: number
  expires_at: number
  token_type: 'bearer'
  user: PublicUser
}

export interface PublicUser {
  id: string
  email: string
  role: string
  confirmed_at: string | null
  last_sign_in_at: string | null
  banned_until: string | null
  created_at: string
  updated_at: string
  user_metadata: Record<string, unknown>
  app_metadata: Record<string, unknown>
}

export interface AuthSettings {
  disable_signup: boolean
  email_confirm_required: boolean
  site_url: string
  jwt_expiry: number          // seconds
  password_min_length: number
}

export const DEFAULT_AUTH_SETTINGS: AuthSettings = {
  disable_signup: false,
  email_confirm_required: false,
  site_url: 'http://localhost:3000',
  jwt_expiry: 3600,
  password_min_length: 6,
}

// ─── Project Types ────────────────────────────────────────────────────────────

export interface Project {
  id: string
  name: string
  owner_id: string
  anon_key: string
  service_role_key: string
  db_schema: string
  db_password: string
  auth_settings: Partial<AuthSettings>
  created_at: string
  updated_at: string
}

export interface ApiKey {
  id: string
  project_id: string
  name: string
  key_prefix: string
  role: 'anon' | 'service_role'
  created_at: string
  last_used_at: string | null
}

// ─── Database / Query Types ───────────────────────────────────────────────────

export type FilterOperator =
  | 'eq' | 'neq'
  | 'gt' | 'gte'
  | 'lt' | 'lte'
  | 'like' | 'ilike'
  | 'in' | 'is'
  | 'cs' | 'cd'

export interface QueryFilter {
  column: string
  operator: FilterOperator
  value: unknown
  negate?: boolean
}

export interface QueryOptions {
  filters?: QueryFilter[]
  select?: string[]
  order?: { column: string; ascending: boolean; nullsFirst?: boolean }[]
  limit?: number
  offset?: number
  single?: boolean
}

export interface TableColumn {
  name: string
  type: string
  udt_name: string
  nullable: boolean
  default_value: string | null
  is_primary_key: boolean
  is_unique: boolean
  is_identity: boolean
}

export interface TableInfo {
  schema: string
  name: string
  columns: TableColumn[]
  row_count: number
  rls_enabled: boolean
  realtime_enabled: boolean
  comment: string | null
}

// ─── Storage Types ────────────────────────────────────────────────────────────

export interface StorageBucket {
  id: string
  project_id: string
  name: string
  public: boolean
  file_size_limit: number | null
  allowed_mime_types: string[] | null
  created_at: string
  updated_at: string
}

export interface StorageObject {
  id: string
  bucket_id: string
  project_id: string
  name: string
  content_type: string
  size: number
  storage_key: string
  owner_id: string | null
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

// ─── Realtime Types ───────────────────────────────────────────────────────────

export type RealtimeChangeType = 'INSERT' | 'UPDATE' | 'DELETE'

export interface RealtimePayload {
  schema: string
  table: string
  type: RealtimeChangeType
  old_record: Record<string, unknown> | null
  new_record: Record<string, unknown> | null
  commit_timestamp: string
}

// ─── RLS Types ────────────────────────────────────────────────────────────────

export interface RLSPolicy {
  table_name: string
  name: string
  command: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'ALL'
  permissive: boolean
  roles: string[]
  using_expression: string | null
  check_expression: string | null
}

// ─── Logs ─────────────────────────────────────────────────────────────────────

export interface RequestLog {
  id: string
  project_id: string
  method: string
  path: string
  status: number
  duration_ms: number
  role: string | null
  ip: string | null
  user_agent: string | null
  created_at: string
}
