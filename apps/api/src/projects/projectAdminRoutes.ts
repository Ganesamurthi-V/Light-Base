import { decryptSecret, encryptSecret, scramVerifier } from '../lib/secrets.js'
import { Router } from 'express'
import type { Request, Response, NextFunction } from 'express'
import { z } from 'zod'
import { pool, queryOne, queryRows } from '../database/pool.js'
import { config } from '../config.js'
import { requirePlatformAuth } from '../middleware/requirePlatformAuth.js'
import { invalidateProjectCache } from '../middleware/resolveProject.js'
import { listTables, listPolicies, listFunctions, invalidateSchemaCache } from '../database/introspection.js'
import { ownerTransaction, withOwnerClient, closeProjectPools } from '../database/projectDb.js'
import { setRealtimeEnabled, realtimeStats } from '../realtime/realtimeServer.js'
import { ident, quoteIdent, quoteLiteral } from '../lib/sql.js'
import { randomToken, sha256 } from '../lib/crypto.js'
import { projectRoles } from './roles.js'
import {
  createTableSpec, createTableSql, columnSpec, addColumnSql, alterColumnSpec, alterColumnSql,
  policySpec, createPolicySql, dropPolicySql,
} from './ddl.js'
import { BadRequestError, NotFoundError } from '@lightbase/core'
import type { Project } from '@lightbase/core'

/**
 * Dashboard-only endpoints for managing one project:
 *   /platform/projects/:projectId/{overview,sql,tables,policies,functions,logs,api-keys,database,realtime}
 */
export const projectAdminRouter = Router({ mergeParams: true })

async function loadOwnedProject(req: Request, _res: Response, next: NextFunction) {
  const project = await queryOne<Project>(
    'SELECT * FROM projects WHERE id::text = $1 AND owner_id = $2',
    [req.params.projectId, req.platformUser!.id]
  )
  if (!project) throw new NotFoundError('Project')
  req.project = project
  next()
}

projectAdminRouter.use(requirePlatformAuth, loadOwnedProject)

const schemaOf = (req: Request) => req.project!.db_schema

// ─── Overview ─────────────────────────────────────────────────────────────────

projectAdminRouter.get('/overview', async (req, res) => {
  const p = req.project!
  const [db, users, storage, requests, hourly] = await Promise.all([
    queryOne<{ tables: number; rows: number; size: number }>(`
      SELECT count(*)::int AS tables,
             coalesce(sum(greatest(coalesce(s.n_live_tup, 0), 0)), 0)::bigint AS rows,
             coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint AS size
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
      WHERE n.nspname = $1 AND c.relkind IN ('r','p')`, [p.db_schema]),
    queryOne<{ total: number; last_7d: number; active_24h: number }>(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS last_7d,
             count(*) FILTER (WHERE last_sign_in_at > now() - interval '24 hours')::int AS active_24h
      FROM auth_users WHERE project_id = $1`, [p.id]),
    queryOne<{ buckets: number; objects: number; size: number }>(`
      SELECT (SELECT count(*)::int FROM storage_buckets WHERE project_id = $1) AS buckets,
             count(o.id)::int AS objects,
             coalesce(sum(o.size), 0)::bigint AS size
      FROM storage_objects o WHERE o.project_id = $1`, [p.id]),
    queryOne<{ total: number; errors: number; avg_ms: number }>(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status >= 400)::int AS errors,
             coalesce(round(avg(duration_ms)), 0)::int AS avg_ms
      FROM request_logs WHERE project_id = $1 AND created_at > now() - interval '24 hours'`, [p.id]),
    queryRows<{ hour: string; total: number; errors: number }>(`
      SELECT to_char(h, 'YYYY-MM-DD"T"HH24:00:00"Z"') AS hour,
             count(l.id)::int AS total,
             count(l.id) FILTER (WHERE l.status >= 400)::int AS errors
      FROM generate_series(date_trunc('hour', now() AT TIME ZONE 'UTC') - interval '23 hours',
                           date_trunc('hour', now() AT TIME ZONE 'UTC'), interval '1 hour') h
      LEFT JOIN request_logs l ON l.project_id = $1
        AND date_trunc('hour', l.created_at AT TIME ZONE 'UTC') = h
      GROUP BY h ORDER BY h`, [p.id]),
  ])
  res.json({
    database: db,
    auth: users,
    storage,
    requests: { ...requests, hourly },
    realtime: realtimeStats(p.id),
  })
})

// ─── SQL editor ───────────────────────────────────────────────────────────────

projectAdminRouter.post('/sql', async (req, res) => {
  const { query } = z.object({ query: z.string().min(1).max(200_000) }).parse(req.body)
  const start = Date.now()
  try {
    const out = await withOwnerClient(req.project!, async (client) => {
      const result = await client.query(query) as unknown as import('pg').QueryResult | import('pg').QueryResult[]
      return Array.isArray(result) ? result : [result]
    })
    invalidateSchemaCache(schemaOf(req))
    const results = out.map(r => ({
      command: r.command,
      rowCount: r.rowCount,
      rows: r.rows ?? [],
      fields: (r.fields ?? []).map(f => f.name),
    }))
    const last = results[results.length - 1]
    res.json({
      // the last statement's result, for simple clients
      rows: last?.rows ?? [],
      rowCount: last?.rowCount ?? 0,
      command: last?.command ?? '',
      fields: last?.fields ?? [],
      results,
      duration_ms: Date.now() - start,
    })
  } catch (err: any) {
    res.status(400).json({
      error: err.message,
      code: err.code,
      detail: err.detail,
      hint: err.hint,
      position: err.position ? Number(err.position) : undefined,
      duration_ms: Date.now() - start,
    })
  }
})

// ─── Tables ───────────────────────────────────────────────────────────────────

projectAdminRouter.get('/tables', async (req, res) => {
  res.json(await listTables(schemaOf(req)))
})

projectAdminRouter.get('/tables/:table', async (req, res) => {
  const schema = schemaOf(req)
  const table = (await listTables(schema)).find(t => t.name === req.params.table)
  if (!table) throw new NotFoundError('Table')
  const [policies, indexes, foreignKeys] = await Promise.all([
    listPolicies(schema, table.name),
    queryRows<{ name: string; definition: string }>(
      `SELECT indexname AS name, indexdef AS definition FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY 1`,
      [schema, table.name]),
    queryRows<{ name: string; definition: string }>(
      `SELECT con.conname AS name, pg_get_constraintdef(con.oid) AS definition
       FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relname = $2 AND con.contype = 'f'`, [schema, table.name]),
  ])
  res.json({ ...table, policies, indexes, foreign_keys: foreignKeys })
})

projectAdminRouter.post('/tables', async (req, res) => {
  const spec = createTableSpec.parse(req.body)
  const schema = schemaOf(req)
  const stmts = createTableSql(schema, spec)
  await ownerTransaction(req.project!, async (client) => {
    for (const s of stmts) await client.query(s)
  })
  if (spec.enable_realtime) await setRealtimeEnabled(schema, spec.name, true)
  invalidateSchemaCache(schema)
  res.status(201).json({ name: spec.name, sql: stmts.join(';\n') + ';' })
})

projectAdminRouter.patch('/tables/:table', async (req, res) => {
  const body = z.object({
    name: z.string().min(1).max(63).optional(),
    comment: z.string().max(1000).nullable().optional(),
    rls_enabled: z.boolean().optional(),
    realtime_enabled: z.boolean().optional(),
  }).parse(req.body)
  const schema = schemaOf(req)
  const target = `${quoteIdent(schema)}.${ident(req.params.table, 'table name')}`

  await ownerTransaction(req.project!, async (client) => {
    if (body.rls_enabled !== undefined) {
      await client.query(`ALTER TABLE ${target} ${body.rls_enabled ? 'ENABLE' : 'DISABLE'} ROW LEVEL SECURITY`)
    }
    if (body.comment !== undefined) {
      await client.query(`COMMENT ON TABLE ${target} IS ${body.comment ? quoteLiteral(body.comment) : 'NULL'}`)
    }
    if (body.name && body.name !== req.params.table) {
      await client.query(`ALTER TABLE ${target} RENAME TO ${ident(body.name, 'table name')}`)
    }
  })
  if (body.realtime_enabled !== undefined) {
    await setRealtimeEnabled(schema, body.name ?? req.params.table, body.realtime_enabled)
  }
  invalidateSchemaCache(schema)
  res.json({ message: 'Table updated' })
})

projectAdminRouter.delete('/tables/:table', async (req, res) => {
  const cascade = req.query.cascade === 'true'
  await ownerTransaction(req.project!, async (client) => {
    await client.query(`DROP TABLE ${quoteIdent(schemaOf(req))}.${ident(req.params.table, 'table name')}${cascade ? ' CASCADE' : ''}`)
  })
  invalidateSchemaCache(schemaOf(req))
  res.json({ message: 'Table dropped' })
})

projectAdminRouter.post('/tables/:table/columns', async (req, res) => {
  const spec = columnSpec.parse(req.body)
  const sql = addColumnSql(schemaOf(req), req.params.table, spec)
  await ownerTransaction(req.project!, client => client.query(sql))
  invalidateSchemaCache(schemaOf(req))
  res.status(201).json({ sql })
})

projectAdminRouter.patch('/tables/:table/columns/:column', async (req, res) => {
  const spec = alterColumnSpec.parse(req.body)
  const stmts = alterColumnSql(schemaOf(req), req.params.table, req.params.column, spec)
  if (stmts.length === 0) throw new BadRequestError('Nothing to change')
  await ownerTransaction(req.project!, async (client) => {
    for (const s of stmts) await client.query(s)
  })
  invalidateSchemaCache(schemaOf(req))
  res.json({ sql: stmts.join(';\n') + ';' })
})

projectAdminRouter.delete('/tables/:table/columns/:column', async (req, res) => {
  await ownerTransaction(req.project!, client => client.query(
    `ALTER TABLE ${quoteIdent(schemaOf(req))}.${ident(req.params.table, 'table name')} DROP COLUMN ${ident(req.params.column, 'column name')}`
  ))
  invalidateSchemaCache(schemaOf(req))
  res.json({ message: 'Column dropped' })
})

// ─── Policies ─────────────────────────────────────────────────────────────────

projectAdminRouter.get('/policies', async (req, res) => {
  const schema = schemaOf(req)
  const [policies, tables] = await Promise.all([listPolicies(schema), listTables(schema)])
  res.json({
    tables: tables.filter(t => !('kind' in t)).map(t => ({ name: t.name, rls_enabled: t.rls_enabled })),
    policies,
  })
})

projectAdminRouter.post('/policies', async (req, res) => {
  const spec = policySpec.parse(req.body)
  const sql = createPolicySql(schemaOf(req), spec)
  await ownerTransaction(req.project!, client => client.query(sql))
  invalidateSchemaCache(schemaOf(req))
  res.status(201).json({ sql })
})

projectAdminRouter.delete('/policies/:table/:name', async (req, res) => {
  const sql = dropPolicySql(schemaOf(req), req.params.table, req.params.name)
  await ownerTransaction(req.project!, client => client.query(sql))
  invalidateSchemaCache(schemaOf(req))
  res.json({ message: 'Policy dropped' })
})

// ─── Functions ────────────────────────────────────────────────────────────────

projectAdminRouter.get('/functions', async (req, res) => {
  res.json(await listFunctions(schemaOf(req)))
})

// ─── Realtime ─────────────────────────────────────────────────────────────────

projectAdminRouter.get('/realtime', async (req, res) => {
  const tables = await listTables(schemaOf(req))
  res.json({
    ...realtimeStats(req.project!.id),
    tables: tables.filter(t => !('kind' in t)).map(t => ({ name: t.name, realtime_enabled: t.realtime_enabled, rls_enabled: t.rls_enabled })),
  })
})

// ─── Logs ─────────────────────────────────────────────────────────────────────

projectAdminRouter.get('/logs', async (req, res) => {
  const q = z.object({
    limit: z.coerce.number().int().min(1).max(500).default(100),
    offset: z.coerce.number().int().min(0).default(0),
    status: z.enum(['2xx', '3xx', '4xx', '5xx', 'error']).optional(),
    method: z.string().max(10).optional(),
    search: z.string().max(200).optional(),
    since: z.string().datetime().optional(),
  }).parse(req.query)

  const where = ['project_id = $1']
  const values: unknown[] = [req.project!.id]
  const add = (sql: string, v: unknown) => { values.push(v); where.push(sql.replace('?', `$${values.length}`)) }

  if (q.status === 'error') where.push('status >= 400')
  else if (q.status) add('status / 100 = ?', Number(q.status[0]))
  if (q.method) add('method = ?', q.method.toUpperCase())
  if (q.search) add('path ILIKE ?', `%${q.search.replace(/[\\%_]/g, m => `\\${m}`)}%`)
  if (q.since) add('created_at >= ?', q.since)

  const whereSql = where.join(' AND ')
  const [logs, total] = await Promise.all([
    queryRows(`SELECT * FROM request_logs WHERE ${whereSql} ORDER BY created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`, values),
    queryOne<{ count: number }>(`SELECT count(*)::int AS count FROM request_logs WHERE ${whereSql}`, values),
  ])
  res.json({ logs, total: total?.count ?? 0 })
})

projectAdminRouter.delete('/logs', async (req, res) => {
  await pool.query('DELETE FROM request_logs WHERE project_id = $1', [req.project!.id])
  res.json({ message: 'Logs cleared' })
})

// ─── Custom API keys ──────────────────────────────────────────────────────────

projectAdminRouter.get('/api-keys', async (req, res) => {
  res.json(await queryRows(
    'SELECT id, name, key_prefix, role, last_used_at, created_at FROM api_keys WHERE project_id = $1 ORDER BY created_at DESC',
    [req.project!.id]
  ))
})

projectAdminRouter.post('/api-keys', async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(60),
    role: z.enum(['anon', 'service_role']),
  }).parse(req.body)
  const key = `lb_${body.role === 'service_role' ? 'sk' : 'pk'}_${randomToken(24)}`
  const row = await queryOne(
    `INSERT INTO api_keys (project_id, name, key_prefix, key_hash, role)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, name, key_prefix, role, last_used_at, created_at`,
    [req.project!.id, body.name, key.slice(0, 12), sha256(key), body.role]
  )
  // The full key is only ever returned here
  res.status(201).json({ ...row, key })
})

projectAdminRouter.delete('/api-keys/:keyId', async (req, res) => {
  const r = await pool.query('DELETE FROM api_keys WHERE id::text = $1 AND project_id = $2', [req.params.keyId, req.project!.id])
  if (r.rowCount === 0) throw new NotFoundError('API key')
  res.json({ message: 'API key revoked' })
})

// ─── Direct database access ──────────────────────────────────────────────────

function databaseInfo(p: Project) {
  const user = projectRoles(p.db_schema).owner
  const url = new URL(config.databaseUrl)
  const database = url.pathname.replace(/^\//, '')
  const password = decryptSecret(p.db_password)
  return {
    host: config.databasePublicHost,
    port: config.databasePublicPort,
    database,
    user,
    password,
    schema: p.db_schema,
    connection_string: `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${config.databasePublicHost}:${config.databasePublicPort}/${database}`,
  }
}

projectAdminRouter.get('/database', async (req, res) => {
  res.json(databaseInfo(req.project!))
})

projectAdminRouter.post('/database/reset-password', async (req, res) => {
  const password = randomToken(24)
  const owner = projectRoles(req.project!.db_schema).owner
  await pool.query(`ALTER ROLE ${quoteIdent(owner)} PASSWORD ${quoteLiteral(scramVerifier(password))}`)
  const updated = await queryOne<Project>('UPDATE projects SET db_password = $1 WHERE id = $2 RETURNING *', [encryptSecret(password), req.project!.id])
  invalidateProjectCache(req.project!.id)
  await closeProjectPools(req.project!.id)
  res.json(databaseInfo(updated!))
})
