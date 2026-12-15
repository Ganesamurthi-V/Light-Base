import { encryptSecret } from '../lib/secrets.js'
import { Router } from 'express'
import { z } from 'zod'
import { v4 as uuidv4 } from 'uuid'
import { pool, queryRows, queryOne, withTransaction } from '../database/pool.js'
import { requirePlatformAuth } from '../middleware/requirePlatformAuth.js'
import { invalidateProjectCache } from '../middleware/resolveProject.js'
import { NotFoundError } from '@lightbase/core'
import type { Project } from '@lightbase/core'
import { deprovisionProject, provisionProject, schemaNameFor } from './provisioning.js'
import { storage } from '../storage/drivers.js'
import { randomToken } from '../lib/crypto.js'

export const projectsRouter = Router()
projectsRouter.use(requirePlatformAuth)

// db_password is only returned by GET /:id/database
const PROJECT_COLUMNS = `id, name, owner_id, db_schema, anon_key, service_role_key, auth_settings, created_at, updated_at`

// ─── List projects for current platform user ──────────────────────────────────
projectsRouter.get('/', async (req, res) => {
  const projects = await queryRows<Project>(
    `SELECT ${PROJECT_COLUMNS},
            (SELECT count(*)::int FROM auth_users u WHERE u.project_id = projects.id) AS user_count
     FROM projects WHERE owner_id = $1 ORDER BY created_at DESC`,
    [req.platformUser!.id]
  )
  res.json(projects)
})

// ─── Get single project ───────────────────────────────────────────────────────
projectsRouter.get('/:id', async (req, res) => {
  const project = await queryOne<Project>(
    `SELECT ${PROJECT_COLUMNS} FROM projects WHERE id::text = $1 AND owner_id = $2`,
    [req.params.id, req.platformUser!.id]
  )
  if (!project) throw new NotFoundError('Project')
  res.json(project)
})

// ─── Create project ───────────────────────────────────────────────────────────
projectsRouter.post('/', async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(60) }).parse(req.body)

  const id = uuidv4()
  const schema = schemaNameFor(id)
  const dbPassword = randomToken(24)

  const project = await withTransaction(async (client) => {
    const result = await client.query<Project>(
      `INSERT INTO projects (id, name, owner_id, db_schema, db_password)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${PROJECT_COLUMNS}`,
      [id, body.name, req.platformUser!.id, schema, encryptSecret(dbPassword)]
    )
    await provisionProject(client, { id, db_schema: schema, db_password: dbPassword })
    return result.rows[0]
  })

  res.status(201).json(project)
})

// ─── Update project ───────────────────────────────────────────────────────────
projectsRouter.patch('/:id', async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    auth_settings: z.object({
      disable_signup: z.boolean().optional(),
      email_confirm_required: z.boolean().optional(),
      site_url: z.string().url().optional(),
      jwt_expiry: z.number().int().min(300).max(60 * 60 * 24 * 7).optional(),
      password_min_length: z.number().int().min(6).max(72).optional(),
    }).optional(),
  }).parse(req.body)

  const result = await pool.query<Project>(
    `UPDATE projects
     SET name = coalesce($1, name),
         auth_settings = auth_settings || coalesce($2::jsonb, '{}'::jsonb)
     WHERE id::text = $3 AND owner_id = $4
     RETURNING ${PROJECT_COLUMNS}`,
    [body.name ?? null, body.auth_settings ? JSON.stringify(body.auth_settings) : null, req.params.id, req.platformUser!.id]
  )
  if (result.rows.length === 0) throw new NotFoundError('Project')
  invalidateProjectCache(req.params.id)
  res.json(result.rows[0])
})

// ─── Delete project ───────────────────────────────────────────────────────────
projectsRouter.delete('/:id', async (req, res) => {
  const project = await queryOne<Project>(
    'SELECT id, db_schema FROM projects WHERE id::text = $1 AND owner_id = $2',
    [req.params.id, req.platformUser!.id]
  )
  if (!project) throw new NotFoundError('Project')

  const objects = await queryRows<{ storage_key: string }>(
    'SELECT storage_key FROM storage_objects WHERE project_id = $1', [project.id]
  )
  await storage.delete(objects.map(o => o.storage_key)).catch(err =>
    console.error('[projects] failed to delete storage objects:', err.message))

  await pool.query('DELETE FROM projects WHERE id = $1', [project.id])
  await deprovisionProject(project.id, project.db_schema)
  invalidateProjectCache(project.id)
  res.json({ message: 'Project deleted' })
})

// ─── Rotate API keys ──────────────────────────────────────────────────────────
projectsRouter.post('/:id/rotate-keys', async (req, res) => {
  const result = await pool.query<Project>(
    `UPDATE projects
     SET anon_key = encode(gen_random_bytes(32), 'hex'),
         service_role_key = encode(gen_random_bytes(32), 'hex')
     WHERE id::text = $1 AND owner_id = $2
     RETURNING ${PROJECT_COLUMNS}`,
    [req.params.id, req.platformUser!.id]
  )
  if (result.rows.length === 0) throw new NotFoundError('Project')
  invalidateProjectCache(req.params.id)
  res.json(result.rows[0])
})
