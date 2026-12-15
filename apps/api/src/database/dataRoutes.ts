import { Router } from 'express'
import type { Request, Response } from 'express'
import { AppError, BadRequestError, NotFoundError } from '@supabase-lite/core'
import {
  parseRequest, parseFilters, parseSelect, selectRows, insertRows, updateRows, deleteRows, callFunction,
} from './queryEngine.js'
import { listTables, listFunctions } from './introspection.js'
import { withProjectRole } from './projectDb.js'
import { resolveProject } from '../middleware/resolveProject.js'
import { apiContext, requireRole } from '../middleware/apiContext.js'

export const dataRouter = Router({ mergeParams: true })

dataRouter.use(resolveProject, apiContext)

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parsePrefer(req: Request): Record<string, string> {
  const out: Record<string, string> = {}
  const header = req.headers.prefer
  const raw = Array.isArray(header) ? header.join(',') : header ?? ''
  for (const part of raw.split(/[,;]/)) {
    const [k, v] = part.trim().split('=')
    if (k) out[k.trim()] = (v ?? '').trim()
  }
  return out
}

function wantsSingle(req: Request): boolean {
  return req.query.single === 'true' || (req.headers.accept ?? '').includes('application/vnd.pgrst.object+json')
}

function sendRows(req: Request, res: Response, rows: Record<string, unknown>[], status = 200): void {
  if (wantsSingle(req)) {
    if (rows.length !== 1) {
      throw new AppError(406, `JSON object requested, multiple (or no) rows returned (${rows.length})`, 'PGRST116')
    }
    res.status(status).json(rows[0])
    return
  }
  res.status(status).json(rows)
}

function setContentRange(res: Response, offset: number, returned: number, total: number | null): void {
  const end = returned === 0 ? '*' : `${offset}-${offset + returned - 1}`
  res.setHeader('Content-Range', `${end}/${total ?? '*'}`)
}

// ─── OpenAPI-ish metadata (service role only) ────────────────────────────────

dataRouter.get('/', requireRole('service_role'), async (req, res) => {
  const schema = req.project!.db_schema
  const [tables, functions] = await Promise.all([listTables(schema), listFunctions(schema)])
  res.json({ tables, functions })
})

// ─── RPC ──────────────────────────────────────────────────────────────────────

dataRouter.post('/rpc/:fn', async (req, res) => {
  const result = await withProjectRole(req.project!, req.ctx!, client =>
    callFunction(client, req.project!.db_schema, req.params.fn, req.body ?? {})
  )
  res.json(result)
})

dataRouter.get('/rpc/:fn', async (req, res) => {
  const args: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(req.query)) if (k !== 'apikey' && typeof v === 'string') args[k] = v
  const result = await withProjectRole(req.project!, req.ctx!, client =>
    callFunction(client, req.project!.db_schema, req.params.fn, args)
  )
  res.json(result)
})

// ─── SELECT ───────────────────────────────────────────────────────────────────

async function handleSelect(req: Request, res: Response, head = false) {
  const prefer = parsePrefer(req)
  const parsed = parseRequest(req.query as Record<string, unknown>, { defaultLimit: 1000, maxLimit: 1000 })
  const withCount = prefer.count === 'exact' || req.query.count === 'exact'

  const { rows, count } = await withProjectRole(req.project!, req.ctx!, client =>
    selectRows(client, req.project!.db_schema, req.params.table, parsed, { count: withCount })
  )

  setContentRange(res, parsed.offset ?? 0, rows.length, count)
  if (head) return res.status(200).end()
  sendRows(req, res, rows)
}

dataRouter.get('/:table', (req, res) => handleSelect(req, res))
dataRouter.head('/:table', (req, res) => handleSelect(req, res, true))

// ─── INSERT / UPSERT ──────────────────────────────────────────────────────────

dataRouter.post('/:table', async (req, res) => {
  const prefer = parsePrefer(req)
  const body = req.body
  if (body === undefined || body === null || typeof body !== 'object') {
    throw new BadRequestError('Request body must be a JSON object or array')
  }
  const isBulk = Array.isArray(body)
  const rows = isBulk ? body : [body]

  const upsert = prefer.resolution === 'merge-duplicates' ? 'merge'
    : prefer.resolution === 'ignore-duplicates' ? 'ignore'
    : undefined
  const onConflict = typeof req.query.on_conflict === 'string'
    ? req.query.on_conflict.split(',').map(s => s.trim()).filter(Boolean)
    : undefined
  const minimal = prefer.return === 'minimal'

  const inserted = await withProjectRole(req.project!, req.ctx!, async client => {
    const out = await insertRows(client, req.project!.db_schema, req.params.table, rows, {
      upsert, onConflict, returning: !minimal,
    })
    // Optional ?select= narrows the returned representation
    if (!minimal && typeof req.query.select === 'string' && req.query.select !== '*') {
      const select = parseSelect(req.query.select)
      const cols = select.filter(s => s.kind === 'column').map(s => s.column!)
      if (cols.length && select.every(s => s.kind === 'column')) {
        return out.map(r => Object.fromEntries(cols.map(c => [c, r[c]])))
      }
    }
    return out
  })

  if (minimal) return res.status(201).end()
  if (wantsSingle(req) || !isBulk) {
    if (!isBulk && inserted.length <= 1) return res.status(201).json(inserted[0] ?? null)
  }
  sendRows(req, res, inserted, 201)
})

// ─── UPDATE ───────────────────────────────────────────────────────────────────

dataRouter.patch('/:table', async (req, res) => {
  const prefer = parsePrefer(req)
  const filters = parseFilters(req.query as Record<string, unknown>)
  const rows = await withProjectRole(req.project!, req.ctx!, client =>
    updateRows(client, req.project!.db_schema, req.params.table, req.body, filters)
  )
  setContentRange(res, 0, rows.length, rows.length)
  if (prefer.return === 'minimal') return res.status(204).end()
  sendRows(req, res, rows)
})

// ─── DELETE ───────────────────────────────────────────────────────────────────

dataRouter.delete('/:table', async (req, res) => {
  const prefer = parsePrefer(req)
  const filters = parseFilters(req.query as Record<string, unknown>)
  const rows = await withProjectRole(req.project!, req.ctx!, client =>
    deleteRows(client, req.project!.db_schema, req.params.table, filters)
  )
  setContentRange(res, 0, rows.length, rows.length)
  if (prefer.return === 'representation') return sendRows(req, res, rows)
  res.json({ count: rows.length })
})

// Unknown methods on a table
dataRouter.all('/:table', () => {
  throw new NotFoundError('Route')
})
