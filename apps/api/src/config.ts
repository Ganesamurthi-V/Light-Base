import 'dotenv/config'

function required(key: string): string {
  const val = process.env[key]
  if (!val) throw new Error(`Missing required env var: ${key}`)
  return val
}

function optional(key: string, fallback: string): string {
  const val = process.env[key]
  return val === undefined || val === '' ? fallback : val
}

function bool(key: string, fallback: boolean): boolean {
  const val = process.env[key]
  if (val === undefined || val === '') return fallback
  return ['1', 'true', 'yes', 'on'].includes(val.toLowerCase())
}

const nodeEnv = optional('NODE_ENV', 'development')
const jwtSecret = required('JWT_SECRET')

if (nodeEnv === 'production' && (jwtSecret.length < 32 || jwtSecret.startsWith('CHANGE_ME'))) {
  throw new Error('JWT_SECRET must be a random string of at least 32 characters in production')
}

export const config = {
  port: parseInt(optional('PORT', '3001'), 10),
  nodeEnv,

  // PostgreSQL
  databaseUrl: required('DATABASE_URL'),
  /** Host/port shown to users for direct database connections */
  databasePublicHost: optional('DATABASE_PUBLIC_HOST', 'localhost'),
  databasePublicPort: parseInt(optional('DATABASE_PUBLIC_PORT', '5432'), 10),

  // JWT
  jwtSecret,
  platformTokenExpiry: optional('PLATFORM_TOKEN_EXPIRY', '24h'),
  refreshTokenDays: parseInt(optional('REFRESH_TOKEN_DAYS', '30'), 10),

  // Storage
  storageDriver: optional('STORAGE_DRIVER', 'local') as 'local' | 's3',
  storageLocalPath: optional('STORAGE_LOCAL_PATH', './data/storage'),
  storageEndpoint: optional('STORAGE_ENDPOINT', 'http://localhost:9000'),
  storageRegion: optional('STORAGE_REGION', 'us-east-1'),
  storageAccessKey: optional('STORAGE_ACCESS_KEY', 'minioadmin'),
  storageSecretKey: optional('STORAGE_SECRET_KEY', 'minioadmin'),
  storageBucket: optional('STORAGE_BUCKET', 'supabase-lite'),
  storageMaxFileSize: parseInt(optional('STORAGE_MAX_FILE_SIZE', String(50 * 1024 * 1024)), 10),

  // URLs
  dashboardUrl: optional('DASHBOARD_URL', 'http://localhost:3000'),
  apiPublicUrl: optional('API_PUBLIC_URL', 'http://localhost:3001'),

  // Email (Resend)
  resendApiKey: optional('RESEND_API_KEY', ''),
  emailFrom: optional('EMAIL_FROM', 'noreply@localhost'),

  // Platform
  platformAdminEmail: optional('PLATFORM_ADMIN_EMAIL', ''),
  platformAdminPassword: optional('PLATFORM_ADMIN_PASSWORD', ''),
  platformAllowSignup: bool('PLATFORM_ALLOW_SIGNUP', true),

  // Observability
  logRetentionDays: parseInt(optional('LOG_RETENTION_DAYS', '7'), 10),
  requestLogging: bool('REQUEST_LOGGING', true),
  sqlLogging: bool('SQL_LOGGING', false),

  isProd: () => nodeEnv === 'production',
  isDev: () => nodeEnv !== 'production',
  isTest: () => nodeEnv === 'test',
} as const
