import type { PoolClient } from 'pg'
import { pool, queryRows, queryOne } from '../database/pool.js'
import type { FilterOperator, QueryFilter, QueryOptions, TableInfo } from '@supabase-lite/core'
import { BadRequestError, ForbiddenError, NotFoundError } from '@supabase-lite/core'

// ─── Schema introspection ─────────────────────────────────────────────────────

export async function getProjectTables(schema: string): Promise<TableInfo[]> {
  const rows = await queryRows<{
    table_name: string
    column_name: string
    data_type: string
    is_nullable: string
    column_default: string | null
  }>(`
    SELECT
      c.table_name,
      c.column_name,
      c.data_type,
      c.is_nullable,
      c.column_default
    FROM information_schema.columns c
    WHERE c.table_schema = $1
      AND c.table_name NOT LIKE '\\_\\_%'
    ORDER BY c.table_name, c.ordinal_position
  `, [schema])

  // Get primary keys
  const pkRows = await queryRows<{ table_name: string; column_name: string }>(`
    SELECT kcu.table_name, kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
    WHERE tc.constraint_type = 'PRIMARY KEY'
      AND tc.table_schema = $1
  `, [schema])

  const pkMap = new Map<string, Set<string>>()
  for (const { table_name, column_name } of pkRows) {
    if (!pkMap.has(table_name)) pkMap.set(table_name, new Set())
    pkMap.get(table_name)!.add(column_name)
  }

  // Group by table
  const tableMap = new Map<string, TableInfo>()
  for (const row of rows) {
    if (!tableMap.has(row.table_name)) {
      tableMap.set(row.table_name, {
        schema,
        name: row.table_name,
        columns: [],
        row_count: 0,
      })
    }
    tableMap.get(row.table_name)!.columns.push({
      name: row.column_name,
      type: row.data_type,
      nullable: row.is_nullable === 'YES',
      default_value: row.column_default,
      is_primary_key: pkMap.get(row.table_name)?.has(row.column_name) ?? false,
      is_unique: false,
    })
  }

  return Array.from(tableMap.values())
}

// ─── Query builder ────────────────────────────────────────────────────────────

const SAFE_OPERATOR_MAP: Record<FilterOperator, string> = {
  eq: '=',
  neq: '!=',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  like: 'LIKE',
  ilike: 'ILIKE',
  in: 'IN',
  is: 'IS',
}

function buildWhereClause(
  filters: QueryFilter[],
  paramOffset: number
): { sql: string; values: unknown[] } {
  if (filters.length === 0) return { sql: '', values: [] }

  const parts: string[] = []
  const values: unknown[] = []
  let idx = paramOffset

  for (const filter of filters) {
    const op = SAFE_OPERATOR_MAP[filter.operator]
    if (!op) throw new BadRequestError(`Unknown operator: ${filter.operator}`)

    // Sanitize column name (no injection via column)
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(filter.column)) {
      throw new BadRequestError(`Invalid column name: ${filter.column}`)
    }

    if (filter.operator === 'in') {
      const arr = Array.isArray(filter.value) ? filter.value : [filter.value]
      const placeholders = arr.map(() => `$${idx++}`).join(', ')
      parts.push(`"${filter.column}" IN (${placeholders})`)
      values.push(...arr)
    } else if (filter.operator === 'is') {
      parts.push(`"${filter.column}" IS ${filter.value === null ? 'NULL' : 'NOT NULL'}`)
    } else {
      parts.push(`"${filter.column}" ${op} $${idx++}`)
      values.push(filter.value)
    }
  }

  return { sql: `WHERE ${parts.join(' AND ')}`, values }
}

function sanitizeIdentifier(name: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new BadRequestError(`Invalid identifier: ${name}`)
  }
  return `"${name}"`
}

// ─── CRUD operations ──────────────────────────────────────────────────────────

export async function selectRows(
  schema: string,
  table: string,
  options: QueryOptions = {}
): Promise<Record<string, unknown>[]> {
  const safeSchema = sanitizeIdentifier(schema)
  const safeTable = sanitizeIdentifier(table)

  const selectCols = options.select?.length
    ? options.select.map(c => sanitizeIdentifier(c)).join(', ')
    : '*'

  const { sql: whereSql, values: whereValues } = buildWhereClause(options.filters ?? [], 1)

  let orderSql = ''
  if (options.order?.length) {
    const parts = options.order.map(o =>
      `${sanitizeIdentifier(o.column)} ${o.ascending ? 'ASC' : 'DESC'}`
    )
    orderSql = `ORDER BY ${parts.join(', ')}`
  }

  const limitSql = options.limit ? `LIMIT ${parseInt(String(options.limit), 10)}` : ''
  const offsetSql = options.offset ? `OFFSET ${parseInt(String(options.offset), 10)}` : ''

  const sql = `
    SELECT ${selectCols}
    FROM ${safeSchema}.${safeTable}
    ${whereSql}
    ${orderSql}
    ${limitSql}
    ${offsetSql}
  `.trim()

  const result = await pool.query(sql, whereValues)
  return result.rows
}

export async function insertRow(
  schema: string,
  table: string,
  data: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const safeSchema = sanitizeIdentifier(schema)
  const safeTable = sanitizeIdentifier(table)

  const columns = Object.keys(data)
  if (columns.length === 0) throw new BadRequestError('No data provided')

  columns.forEach(c => sanitizeIdentifier(c))

  const colSql = columns.map(c => `"${c}"`).join(', ')
  const valSql = columns.map((_, i) => `$${i + 1}`).join(', ')
  const values = Object.values(data)

  const result = await pool.query(
    `INSERT INTO ${safeSchema}.${safeTable} (${colSql}) VALUES (${valSql}) RETURNING *`,
    values
  )
  return result.rows[0]
}

export async function updateRows(
  schema: string,
  table: string,
  data: Record<string, unknown>,
  filters: QueryFilter[]
): Promise<Record<string, unknown>[]> {
  const safeSchema = sanitizeIdentifier(schema)
  const safeTable = sanitizeIdentifier(table)

  const columns = Object.keys(data)
  if (columns.length === 0) throw new BadRequestError('No data provided')
  if (filters.length === 0) throw new BadRequestError('Filters required for UPDATE to prevent full-table update')

  columns.forEach(c => sanitizeIdentifier(c))

  const setSql = columns.map((c, i) => `"${c}" = $${i + 1}`).join(', ')
  const { sql: whereSql, values: whereValues } = buildWhereClause(filters, columns.length + 1)
  const values = [...Object.values(data), ...whereValues]

  const result = await pool.query(
    `UPDATE ${safeSchema}.${safeTable} SET ${setSql} ${whereSql} RETURNING *`,
    values
  )
  return result.rows
}

export async function deleteRows(
  schema: string,
  table: string,
  filters: QueryFilter[]
): Promise<number> {
  const safeSchema = sanitizeIdentifier(schema)
  const safeTable = sanitizeIdentifier(table)

  if (filters.length === 0) throw new BadRequestError('Filters required for DELETE to prevent full-table delete')

  const { sql: whereSql, values: whereValues } = buildWhereClause(filters, 1)

  const result = await pool.query(
    `DELETE FROM ${safeSchema}.${safeTable} ${whereSql}`,
    whereValues
  )
  return result.rowCount ?? 0
}

// ─── Parse query string filters (e.g. ?email=eq.user@example.com) ─────────────

export function parseFiltersFromQuery(query: Record<string, string>): QueryFilter[] {
  const SKIP = new Set(['select', 'order', 'limit', 'offset'])
  const filters: QueryFilter[] = []

  for (const [key, value] of Object.entries(query)) {
    if (SKIP.has(key)) continue

    // value format: "operator.actualValue"  e.g. "eq.hello" or "gt.100"
    const dotIdx = value.indexOf('.')
    if (dotIdx === -1) {
      // bare value = equality
      filters.push({ column: key, operator: 'eq', value })
      continue
    }

    const op = value.slice(0, dotIdx) as FilterOperator
    const rawVal = value.slice(dotIdx + 1)

    let parsed: unknown = rawVal
    if (rawVal === 'null') parsed = null
    else if (rawVal === 'true') parsed = true
    else if (rawVal === 'false') parsed = false
    else if (!isNaN(Number(rawVal))) parsed = Number(rawVal)

    if (op === 'in') {
      parsed = rawVal.replace(/^\(|\)$/g, '').split(',').map(v => v.trim())
    }

    filters.push({ column: key, operator: op, value: parsed })
  }

  return filters
}
