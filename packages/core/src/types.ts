// ─── Auth Types ───────────────────────────────────────────────────────────────

export interface JWTPayload {
  sub: string        // user id
  email: string
  role: string
  project_id: string
  iat: number
  exp: number
}

export interface UserRecord {
  id: string
  email: string
  password_hash: string | null
  role: string
  confirmed_at: string | null
  created_at: string
  updated_at: string
  raw_user_meta_data: Record<string, unknown>
}

export interface AuthSession {
  access_token: string
  refresh_token: string
  expires_in: number
  token_type: 'bearer'
  user: PublicUser
}

export interface PublicUser {
  id: string
  email: string
  role: string
  confirmed_at: string | null
  created_at: string
  updated_at: string
  user_metadata: Record<string, unknown>
}

// ─── Project Types ────────────────────────────────────────────────────────────

export interface Project {
  id: string
  name: string
  owner_id: string
  anon_key: string
  service_role_key: string
  db_schema: string
  created_at: string
  updated_at: string
}

export interface ApiKey {
  id: string
  project_id: string
  name: string
  key_hash: string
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

export interface QueryFilter {
  column: string
  operator: FilterOperator
  value: unknown
}

export interface QueryOptions {
  filters?: QueryFilter[]
  select?: string[]
  order?: { column: string; ascending: boolean }[]
  limit?: number
  offset?: number
  single?: boolean
}

export interface TableColumn {
  name: string
  type: string
  nullable: boolean
  default_value: string | null
  is_primary_key: boolean
  is_unique: boolean
}

export interface TableInfo {
  schema: string
  name: string
  columns: TableColumn[]
  row_count: number
}

// ─── Storage Types ────────────────────────────────────────────────────────────

export interface StorageBucket {
  id: string
  project_id: string
  name: string
  public: boolean
  created_at: string
  updated_at: string
}

export interface StorageObject {
  id: string
  bucket_id: string
  name: string
  content_type: string
  size: number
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
  id: string
  project_id: string
  table_name: string
  name: string
  operation: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'ALL'
  using_expression: string | null
  check_expression: string | null
  role: string
  created_at: string
}
