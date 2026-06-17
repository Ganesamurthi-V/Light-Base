import 'dotenv/config'

function required(key: string): string {
  const val = process.env[key]
  if (!val) throw new Error(`Missing required env var: ${key}`)
  return val
}

function optional(key: string, fallback: string): string {
  return process.env[key] ?? fallback
}

export const config = {
  port: parseInt(optional('PORT', '3001'), 10),
  nodeEnv: optional('NODE_ENV', 'development'),

  // PostgreSQL
  databaseUrl: required('DATABASE_URL'),

  // Redis (optional for dev, required for realtime/queues)
  redisUrl: optional('REDIS_URL', 'redis://localhost:6379'),

  // JWT
  jwtSecret: required('JWT_SECRET'),
  jwtAccessExpiry: optional('JWT_ACCESS_EXPIRY', '1h'),
  jwtRefreshExpiry: optional('JWT_REFRESH_EXPIRY', '7d'),

  // Storage (MinIO / S3-compatible)
  storageEndpoint: optional('STORAGE_ENDPOINT', 'http://localhost:9000'),
  storageAccessKey: optional('STORAGE_ACCESS_KEY', 'minioadmin'),
  storageSecretKey: optional('STORAGE_SECRET_KEY', 'minioadmin'),
  storageBucket: optional('STORAGE_BUCKET', 'supabase-lite'),
  storagePublicUrl: optional('STORAGE_PUBLIC_URL', 'http://localhost:9000'),

  // CORS
  dashboardUrl: optional('DASHBOARD_URL', 'http://localhost:3000'),

  // Email (Resend)
  resendApiKey: optional('RESEND_API_KEY', ''),
  emailFrom: optional('EMAIL_FROM', 'noreply@localhost'),

  // Platform
  platformAdminEmail: optional('PLATFORM_ADMIN_EMAIL', 'admin@localhost'),
  platformAdminPassword: optional('PLATFORM_ADMIN_PASSWORD', 'changeme'),

  isProd: () => process.env.NODE_ENV === 'production',
  isDev: () => process.env.NODE_ENV !== 'production',
} as const
