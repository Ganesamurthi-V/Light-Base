export interface PlatformUser { id: string; email: string; role: string; created_at: string }

export interface AuthSettings {
  disable_signup: boolean
  email_confirm_required: boolean
  site_url: string
  jwt_expiry: number
  password_min_length: number
}

export interface Project {
  id: string
  name: string
  owner_id: string
  db_schema: string
  anon_key: string
  service_role_key: string
  auth_settings: Partial<AuthSettings>
  user_count?: number
  created_at: string
  updated_at: string
}

export interface Column {
  name: string
  type: string
  udt_name: string
  nullable: boolean
  default_value: string | null
  is_primary_key: boolean
  is_unique: boolean
  is_identity: boolean
}

export interface Table {
  schema: string
  name: string
  columns: Column[]
  row_count: number
  rls_enabled: boolean
  realtime_enabled: boolean
  comment: string | null
  kind?: 'view' | 'materialized_view'
}

export interface Policy {
  table_name: string
  name: string
  command: 'ALL' | 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE'
  permissive: boolean
  roles: string[]
  using_expression: string | null
  check_expression: string | null
}

export interface TableDetail extends Table {
  policies: Policy[]
  indexes: { name: string; definition: string }[]
  foreign_keys: { name: string; definition: string }[]
}

export interface DbFunction {
  name: string
  arguments: string
  arg_names: string[]
  arg_types: string[]
  return_type: string
  returns_set: boolean
  language: string
  volatility: string
  security_definer: boolean
}

export interface SqlStatementResult { command: string; rowCount: number | null; rows: Record<string, unknown>[]; fields: string[] }
export interface SqlResult extends SqlStatementResult { results: SqlStatementResult[]; duration_ms: number }

export interface AuthUser {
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

export interface Bucket {
  id: string
  name: string
  public: boolean
  file_size_limit: number | null
  allowed_mime_types: string[] | null
  object_count?: number
  total_size?: number
  created_at: string
}

export interface StorageObject {
  id: string
  name: string
  content_type: string
  size: number
  owner_id: string | null
  created_at: string
  updated_at: string
}

export interface RequestLog {
  id: string
  method: string
  path: string
  status: number
  duration_ms: number
  role: string | null
  ip: string | null
  user_agent: string | null
  created_at: string
}

export interface ApiKeyRow { id: string; name: string; key_prefix: string; role: 'anon' | 'service_role'; last_used_at: string | null; created_at: string }

export interface Overview {
  database: { tables: number; rows: number; size: number }
  auth: { total: number; last_7d: number; active_24h: number }
  storage: { buckets: number; objects: number; size: number }
  requests: { total: number; errors: number; avg_ms: number; hourly: { hour: string; total: number; errors: number }[] }
  realtime: { connections: number; subscriptions: number }
}

export interface DatabaseInfo {
  host: string; port: number; database: string; user: string; password: string; schema: string; connection_string: string
}

export interface ColumnSpec {
  name: string
  type: string
  nullable?: boolean
  default?: string | null
  primary_key?: boolean
  unique?: boolean
  identity?: boolean
  references?: { table: string; column: string; on_delete?: string } | null
}
