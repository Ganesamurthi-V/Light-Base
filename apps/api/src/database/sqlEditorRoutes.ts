import { Router } from 'express'
import { z } from 'zod'
import { pool } from '../database/pool.js'
import { requirePlatformAuth } from '../middleware/requirePlatformAuth.js'
import { queryOne } from '../database/pool.js'
import { NotFoundError, ForbiddenError, BadRequestError } from '@supabase-lite/core'

export const sqlEditorRouter = Router()

// Only platform users (dashboard) can run arbitrary SQL
sqlEditorRouter.post('/projects/:projectId/sql', requirePlatformAuth, async (req, res) => {
  const { projectId } = req.params

  // Verify project belongs to this user
  const project = await queryOne(
    'SELECT * FROM projects WHERE id = $1 AND owner_id = $2',
    [projectId, req.platformUser!.id]
  )
  if (!project) throw new NotFoundError('Project')

  const { query, params = [] } = z.object({
    query: z.string().min(1).max(50000),
    params: z.array(z.unknown()).optional(),
  }).parse(req.body)

  // Block dangerous operations in production unless service_role
  const normalized = query.trim().toUpperCase()
  const isDangerous = ['DROP DATABASE', 'DROP SCHEMA', 'TRUNCATE', 'DROP TABLE'].some(kw =>
    normalized.startsWith(kw)
  )
  if (isDangerous) {
    throw new ForbiddenError('This operation is blocked in the SQL editor for safety. Use migrations instead.')
  }

  const start = Date.now()
  try {
    // Run inside the project's schema search path
    const client = await pool.connect()
    try {
      await client.query(`SET search_path TO "${(project as any).db_schema}", public`)
      const result = await client.query(query, params as unknown[])
      res.json({
        rows: result.rows,
        rowCount: result.rowCount,
        command: result.command,
        duration_ms: Date.now() - start,
      })
    } finally {
      client.release()
    }
  } catch (err: any) {
    res.status(400).json({
      error: err.message,
      code: err.code,
      detail: err.detail,
      hint: err.hint,
      duration_ms: Date.now() - start,
    })
  }
})
