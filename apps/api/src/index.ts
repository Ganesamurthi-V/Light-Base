import 'express-async-errors'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import http from 'http'

import { config } from './config.js'
import { testConnection } from './database/pool.js'
import { runMigrations } from './database/migrations/runner.js'
import { errorHandler } from './middleware/errorHandler.js'
import { attachRealtimeServer } from './realtime/realtimeServer.js'

// Routes
import { platformAuthRouter } from './platform/platformAuthRoutes.js'
import { projectsRouter } from './projects/projectsRoutes.js'
import { authRouter } from './auth/authRoutes.js'
import { dataRouter } from './database/dataRoutes.js'
import { storageRouter } from './storage/storageRoutes.js'
import { sqlEditorRouter } from './database/sqlEditorRoutes.js'

const app = express()

// ─── Global Middleware ────────────────────────────────────────────────────────
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
app.use(cors({
  origin: [config.dashboardUrl, 'http://localhost:3000'],
  credentials: true,
}))
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))
app.use(morgan(config.isDev() ? 'dev' : 'combined'))

// ─── Health ───────────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', version: '0.1.0', timestamp: new Date().toISOString() })
})

// ─── Platform Auth (dashboard login/register) ─────────────────────────────────
app.use('/platform/auth', platformAuthRouter)

// ─── Projects management (dashboard) ─────────────────────────────────────────
app.use('/platform/projects', projectsRouter)

// ─── SQL Editor ───────────────────────────────────────────────────────────────
app.use('/platform', sqlEditorRouter)

// ─── Project-scoped APIs ──────────────────────────────────────────────────────
// All project routes are under /v1/projects/:projectId/...

app.use('/v1/projects/:projectId/auth', authRouter)
app.use('/v1/projects/:projectId/storage', storageRouter)
app.use('/v1/projects/:projectId/rest/v1', dataRouter)

// ─── Error handler (must be last) ────────────────────────────────────────────
app.use(errorHandler)

// ─── Bootstrap ────────────────────────────────────────────────────────────────
async function bootstrap(): Promise<void> {
  await testConnection()
  await runMigrations()

  const httpServer = http.createServer(app)
  attachRealtimeServer(httpServer)

  httpServer.listen(config.port, () => {
    console.log(`
  ╔══════════════════════════════════════════╗
  ║       Supabase-Lite API  v0.1.0          ║
  ║  http://localhost:${config.port}                ║
  ║  env: ${config.nodeEnv.padEnd(34)} ║
  ╚══════════════════════════════════════════╝
    `)
  })
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err)
  process.exit(1)
})
