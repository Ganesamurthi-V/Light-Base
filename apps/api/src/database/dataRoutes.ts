import { Router } from 'express'
import { z } from 'zod'
import {
  selectRows, insertRow, updateRows, deleteRows,
  parseFiltersFromQuery, getProjectTables
} from '../database/queryEngine.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { resolveProject } from '../middleware/resolveProject.js'
import { BadRequestError, NotFoundError } from '@supabase-lite/core'

export const dataRouter = Router({ mergeParams: true })

dataRouter.use(resolveProject)

// ─── List tables (metadata) ───────────────────────────────────────────────────
dataRouter.get('/', requireAuth, async (req, res) => {
  const tables = await getProjectTables(req.project!.db_schema)
  res.json(tables)
})

// ─── SELECT ───────────────────────────────────────────────────────────────────
dataRouter.get('/:table', requireAuth, async (req, res) => {
  const { table } = req.params
  const q = req.query as Record<string, string>

  const filters = parseFiltersFromQuery(q)

  const select = q.select ? q.select.split(',').map(s => s.trim()) : undefined

  const order = q.order
    ? q.order.split(',').map(o => {
        const [col, dir] = o.trim().split('.')
        return { column: col, ascending: dir !== 'desc' }
      })
    : undefined

  const limit = q.limit ? parseInt(q.limit, 10) : 100
  const offset = q.offset ? parseInt(q.offset, 10) : 0

  const rows = await selectRows(req.project!.db_schema, table, {
    filters, select, order, limit, offset,
  })

  // Prefer PostgREST-style: ?select=* returns array, single=true returns object
  if (q.single === 'true') {
    if (rows.length === 0) throw new NotFoundError('Row')
    return res.json(rows[0])
  }

  res.json(rows)
})

// ─── INSERT ───────────────────────────────────────────────────────────────────
dataRouter.post('/:table', requireAuth, async (req, res) => {
  const { table } = req.params
  const data = req.body

  if (Array.isArray(data)) {
    // Bulk insert
    const results = await Promise.all(
      data.map(row => insertRow(req.project!.db_schema, table, row))
    )
    return res.status(201).json(results)
  }

  const row = await insertRow(req.project!.db_schema, table, data)
  res.status(201).json(row)
})

// ─── UPDATE ───────────────────────────────────────────────────────────────────
dataRouter.patch('/:table', requireAuth, async (req, res) => {
  const { table } = req.params
  const q = req.query as Record<string, string>
  const filters = parseFiltersFromQuery(q)

  const rows = await updateRows(req.project!.db_schema, table, req.body, filters)
  res.json(rows)
})

// ─── DELETE ───────────────────────────────────────────────────────────────────
dataRouter.delete('/:table', requireAuth, async (req, res) => {
  const { table } = req.params
  const q = req.query as Record<string, string>
  const filters = parseFiltersFromQuery(q)

  const count = await deleteRows(req.project!.db_schema, table, filters)
  res.json({ count })
})
