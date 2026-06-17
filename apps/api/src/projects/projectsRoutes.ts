import { Router } from 'express'
import { z } from 'zod'
import { pool, queryRows, queryOne } from '../database/pool.js'
import { requirePlatformAuth } from '../middleware/requirePlatformAuth.js'
import { NotFoundError, ConflictError, BadRequestError } from '@supabase-lite/core'
import type { Project } from '@supabase-lite/core'
import { randomBytes } from 'crypto'

export const projectsRouter = Router()

// ─── List projects for current platform user ──────────────────────────────────
projectsRouter.get('/', requirePlatformAuth, async (req, res) => {
  const projects = await queryRows<Project>(
    'SELECT * FROM projects WHERE owner_id = $1 ORDER BY created_at DESC',
    [req.platformUser!.id]
  )
  res.json(projects)
})

// ─── Get single project ───────────────────────────────────────────────────────
projectsRouter.get('/:id', requirePlatformAuth, async (req, res) => {
  const project = await queryOne<Project>(
    'SELECT * FROM projects WHERE id = $1 AND owner_id = $2',
    [req.params.id, req.platformUser!.id]
  )
  if (!project) throw new NotFoundError('Project')
  res.json(project)
})

// ─── Create project ───────────────────────────────────────────────────────────
projectsRouter.post('/', requirePlatformAuth, async (req, res) => {
  const body = z.object({
    name: z.string().min(1).max(60),
  }).parse(req.body)

  // Use project id as schema name prefix for isolation
  const result = await pool.query<Project>(
    `INSERT INTO projects (name, owner_id, db_schema)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [body.name, req.platformUser!.id, 'public']
  )

  const project = result.rows[0]

  // Create schema if not public
  // For simplicity in v1 we use the public schema with table prefixing
  // In v2+ each project gets its own pg schema for true isolation

  res.status(201).json(project)
})

// ─── Update project ───────────────────────────────────────────────────────────
projectsRouter.patch('/:id', requirePlatformAuth, async (req, res) => {
  const body = z.object({ name: z.string().min(1).max(60) }).parse(req.body)

  const result = await pool.query<Project>(
    `UPDATE projects SET name = $1 WHERE id = $2 AND owner_id = $3 RETURNING *`,
    [body.name, req.params.id, req.platformUser!.id]
  )
  if (result.rows.length === 0) throw new NotFoundError('Project')
  res.json(result.rows[0])
})

// ─── Delete project ───────────────────────────────────────────────────────────
projectsRouter.delete('/:id', requirePlatformAuth, async (req, res) => {
  const result = await pool.query(
    'DELETE FROM projects WHERE id = $1 AND owner_id = $2',
    [req.params.id, req.platformUser!.id]
  )
  if (result.rowCount === 0) throw new NotFoundError('Project')
  res.json({ message: 'Project deleted' })
})

// ─── Rotate API keys ──────────────────────────────────────────────────────────
projectsRouter.post('/:id/rotate-keys', requirePlatformAuth, async (req, res) => {
  const result = await pool.query<Project>(
    `UPDATE projects
     SET anon_key = encode(gen_random_bytes(32), 'hex'),
         service_role_key = encode(gen_random_bytes(32), 'hex')
     WHERE id = $1 AND owner_id = $2
     RETURNING *`,
    [req.params.id, req.platformUser!.id]
  )
  if (result.rows.length === 0) throw new NotFoundError('Project')
  res.json(result.rows[0])
})
