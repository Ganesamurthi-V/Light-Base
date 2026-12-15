import type { Request, Response, NextFunction } from 'express'
import { pool } from '../database/pool.js'
import { config } from '../config.js'

/** Records every project API request into request_logs (viewable in the dashboard). */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  if (!config.requestLogging || req.method === 'OPTIONS') return next()
  const start = process.hrtime.bigint()
  const projectId = req.params.projectId

  res.on('finish', () => {
    if (!req.project || req.project.id !== projectId) return
    // Platform (dashboard) traffic is not interesting for the project's logs
    if (req.ctx?.via === 'platform') return
    const duration = Number((process.hrtime.bigint() - start) / 1_000_000n)
    const path = req.originalUrl.replace(/([?&](apikey|token)=)[^&]+/g, '$1***').slice(0, 1000)
    pool.query(
      `INSERT INTO request_logs (project_id, method, path, status, duration_ms, role, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [projectId, req.method, path, res.statusCode, duration, req.ctx?.role ?? null, req.ip ?? null, (req.headers['user-agent'] ?? '').slice(0, 300)]
    ).catch(err => console.error('[logs] failed to write request log:', err.message))
  })
  next()
}
