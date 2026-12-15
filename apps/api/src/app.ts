import { dashboardOrigins, platformCsrf } from './middleware/requirePlatformAuth.js'
import 'express-async-errors'
import express, { json, urlencoded } from 'express'
import type { Request, Response, NextFunction } from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'

import { config } from './config.js'
import { errorHandler } from './middleware/errorHandler.js'
import { requestLogger } from './middleware/requestLogger.js'

import { platformAuthRouter } from './platform/platformAuthRoutes.js'
import { projectsRouter } from './projects/projectsRoutes.js'
import { projectAdminRouter } from './projects/projectAdminRoutes.js'
import { authRouter } from './auth/authRoutes.js'
import { dataRouter } from './database/dataRoutes.js'
import { storageRouter } from './storage/storageRoutes.js'

export const VERSION = '0.2.0'

export function createApp() {
  const app = express()
  app.set('trust proxy', 1)
  app.disable('x-powered-by')

  // ─── Global Middleware ──────────────────────────────────────────────────────
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
  if (!config.isTest()) app.use(morgan(config.isDev() ? 'dev' : 'combined'))

  // Project APIs are called from users' own apps on any origin; credentials are
  // passed in headers (never cookies), so a permissive CORS policy is safe.
  const projectCors = cors({
    origin: true,
    allowedHeaders: ['apikey', 'authorization', 'content-type', 'prefer', 'accept', 'range', 'x-upsert', 'x-content-type', 'x-client-info'],
    exposedHeaders: ['Content-Range', 'Content-Disposition', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
    maxAge: 86400,
  })
  // Platform (dashboard) APIs only accept the dashboard origin
  // and carry the session cookie (credentials)
  const platformCors = cors({
    origin: dashboardOrigins,
    credentials: true,
    maxAge: 86400,
  })

  // Storage uploads need the raw body, so skip JSON parsing for object routes
  const jsonParser = json({ limit: '10mb', type: ['application/json', 'application/*+json'] })
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (/\/storage\/object\/(?!move$|sign\/)/.test(req.path) && req.method !== 'DELETE') return next()
    jsonParser(req, res, next)
  })
  app.use(urlencoded({ extended: true }))

  // ─── Health ─────────────────────────────────────────────────────────────────
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', version: VERSION, timestamp: new Date().toISOString() })
  })

  // ─── Platform (dashboard) ───────────────────────────────────────────────────
  app.use('/platform', platformCors, platformCsrf)
  app.use('/platform/auth', platformAuthRouter)
  app.use('/platform/projects/:projectId', (req, res, next) => {
    // Sub-resources of a project go to the admin router; plain /:id is handled by projectsRouter
    if (req.path === '/' || req.path === '' || req.path === '/rotate-keys') return next('route')
    return projectAdminRouter(req, res, next)
  })
  app.use('/platform/projects', projectsRouter)

  // ─── Project-scoped APIs (/v1/projects/:projectId/...) ──────────────────────
  app.use('/v1', projectCors)
  app.use('/v1/projects/:projectId', requestLogger)
  app.use('/v1/projects/:projectId/auth', authRouter)
  app.use('/v1/projects/:projectId/storage', storageRouter)
  app.use('/v1/projects/:projectId/rest/v1', dataRouter)

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' })
  })

  // ─── Error handler (must be last) ───────────────────────────────────────────
  app.use(errorHandler)
  return app
}
