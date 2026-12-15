import type pg from 'pg'
import { BadRequestError, NotFoundError } from '@supabase-lite/core'
import type { FilterOperator } from '@supabase-lite/core'
import { ident, quoteIdent, assertIdentifier } from '../lib/sql.js'
import { getColumnMeta, getForeignKeys, getPrimaryKey, getTableMeta, listFunctions } from './introspection.js'
import type { ForeignKey } from './introspection.js'

/*
 * A PostgREST-compatible subset:
 *
 *   GET /todos?select=id,title,author:users(name)&done=eq.false&or=(a.gt.1,b.is.null)
 *              &order=created_at.desc.nullslast&limit=20&offset=40
 *
 * All values are sent as bind parameters; identifiers are validated and quoted.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type FilterNode =
  | { kind: 'cond'; column: string; operator: FilterOperator; value: unknown; negate: boolean }
  | { kind: 'and' | 'or'; children: FilterNode[]; negate: boolean }

export interface SelectItem {
  kind: 'star' | 'column' | 'embed'
  column?: string
  alias?: string
  cast?: string
  relation?: string
  hint?: string
  children?: SelectItem[]
}

export interface OrderItem { column: string; ascending: boolean; nullsFirst?: boolean }

export interface ParsedRequest {
  select: SelectItem[]
  filters: FilterNode[]
  order: OrderItem[]
  limit?: number
  offset?: number
}

const OPERATORS: Record<FilterOperator, string> = {
  eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=',
  like: 'LIKE', ilike: 'ILIKE', in: 'IN', is: 'IS', cs: '@>', cd: '<@',
}

/** Query string keys that are not column filters */
export const RESERVED_PARAMS = new Set([
  'select', 'order', 'limit', 'offset', 'single', 'on_conflict', 'columns', 'apikey', 'count', 'or', 'and', 'not.or', 'not.and',
])

const CAST_RE = /^[a-z_][a-z0-9_ ]*(\[\])?$/i

// ─── Parsing helpers ─────────────────────────────────────────────────────────

/** Split on commas that are not inside parentheses or double quotes */
export function splitTopLevel(input: string, sep = ','): string[] {
  const parts: string[] = []
  let depth = 0
  let inQuotes = false
  let cur = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '"' && input[i - 1] !== '\\') inQuotes = !inQuotes
    if (!inQuotes) {
      if (ch === '(') depth++
      if (ch === ')') depth--
      if (ch === sep && depth === 0) {
        parts.push(cur)
        cur = ''
        continue
      }
    }
    cur += ch
  }
  if (depth !== 0 || inQuotes) throw new BadRequestError(`Unbalanced parentheses or quotes in: ${input}`)
  parts.push(cur)
  return parts.map(p => p.trim()).filter(p => p.length > 0)
}

function unquote(v: string): string {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1).replace(/\\"/g, '"')
  return v
}

/** Parse "op.value" or "not.op.value" for a given column */
export function parseCondition(column: string, expr: string): FilterNode {
  assertIdentifier(column, 'column name')
  let negate = false
  let rest = expr
  if (rest.startsWith('not.')) {
    negate = true
    rest = rest.slice(4)
  }
  const dot = rest.indexOf('.')
  if (dot === -1) {
    // bare value → equality (non-standard convenience)
    return { kind: 'cond', column, operator: 'eq', value: rest, negate }
  }
  const op = rest.slice(0, dot) as FilterOperator
  const raw = rest.slice(dot + 1)
  if (!(op in OPERATORS)) throw new BadRequestError(`Unknown operator "${op}" for column ${column}`)

  let value: unknown = raw
  switch (op) {
    case 'in': {
      const inner = raw.replace(/^\(/, '').replace(/\)$/, '')
      value = inner === '' ? [] : splitTopLevel(inner).map(unquote)
      break
    }
    case 'is': {
      const v = raw.toLowerCase()
      if (!['null', 'true', 'false', 'unknown'].includes(v)) {
        throw new BadRequestError(`"is" only accepts null, true, false or unknown`)
      }
      value = v
      break
    }
    case 'like':
    case 'ilike':
      value = unquote(raw).replace(/\*/g, '%')
      break
    default:
      value = unquote(raw)
  }
  return { kind: 'cond', column, operator: op, value, negate }
}

/** Parse logic tree content, e.g. "a.eq.1,and(b.gt.2,c.is.null)" */
export function parseLogic(kind: 'and' | 'or', inner: string, negate = false): FilterNode {
  const body = inner.trim().replace(/^\(/, '').replace(/\)$/, '')
  const children = splitTopLevel(body).map((part): FilterNode => {
    const m = part.match(/^(not\.)?(and|or)\((.*)\)$/s)
    if (m) return parseLogic(m[2] as 'and' | 'or', m[3], !!m[1])
    const dot = part.indexOf('.')
    if (dot === -1) throw new BadRequestError(`Invalid logic condition: ${part}`)
    return parseCondition(part.slice(0, dot), part.slice(dot + 1))
  })
  return { kind, children, negate }
}

export function parseFilters(query: Record<string, unknown>): FilterNode[] {
  const filters: FilterNode[] = []
  for (const [key, rawVal] of Object.entries(query)) {
    const values = Array.isArray(rawVal) ? rawVal : [rawVal]
    for (const v of values) {
      if (typeof v !== 'string') continue
      if (key === 'or' || key === 'and') filters.push(parseLogic(key, v))
      else if (key === 'not.or' || key === 'not.and') filters.push(parseLogic(key.slice(4) as 'and' | 'or', v, true))
      else if (!RESERVED_PARAMS.has(key)) filters.push(parseCondition(key, v))
    }
  }
  return filters
}

export function parseSelect(select: string | undefined): SelectItem[] {
  if (!select || select.trim() === '' || select.trim() === '*') return [{ kind: 'star' }]
  return splitTopLevel(select).map((part): SelectItem => {
    if (part === '*') return { kind: 'star' }

    // embed: [alias:]relation[!hint](children)
    const embed = part.match(/^(?:([a-zA-Z_][\w]*):)?([a-zA-Z_][\w]*)(?:!([a-zA-Z_][\w]*))?\((.*)\)$/s)
    if (embed) {
      const [, alias, relation, hint, inner] = embed
      return { kind: 'embed', alias: alias ?? relation, relation, hint, children: parseSelect(inner) }
    }

    // column: [alias:]column[::cast]
    const col = part.match(/^(?:([a-zA-Z_][\w]*):)?([a-zA-Z_][\w$]*)(?:::([a-zA-Z_][\w ]*(?:\[\])?))?$/)
    if (!col) throw new BadRequestError(`Invalid select item: ${part}`)
    const [, alias, column, cast] = col
    if (cast && !CAST_RE.test(cast)) throw new BadRequestError(`Invalid cast: ${cast}`)
    return { kind: 'column', column, alias, cast }
  })
}

export function parseOrder(order: string | undefined): OrderItem[] {
  if (!order) return []
  return splitTopLevel(order).map(o => {
    const [column, ...mods] = o.split('.')
    assertIdentifier(column, 'order column')
    let ascending = true
    let nullsFirst: boolean | undefined
    for (const m of mods) {
      if (m === 'asc') ascending = true
      else if (m === 'desc') ascending = false
      else if (m === 'nullsfirst') nullsFirst = true
      else if (m === 'nullslast') nullsFirst = false
      else throw new BadRequestError(`Invalid order modifier: ${m}`)
    }
    return { column, ascending, nullsFirst }
  })
}

function parseIntParam(v: unknown, name: string): number | undefined {
  if (v === undefined || v === '') return undefined
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) throw new BadRequestError(`${name} must be a non-negative integer`)
  return n
}

export function parseRequest(query: Record<string, unknown>, opts: { defaultLimit?: number; maxLimit?: number } = {}): ParsedRequest {
  const maxLimit = opts.maxLimit ?? 1000
  let limit = parseIntParam(query.limit, 'limit') ?? opts.defaultLimit
  if (limit !== undefined) limit = Math.min(limit, maxLimit)
  return {
    select: parseSelect(typeof query.select === 'string' ? query.select : undefined),
    filters: parseFilters(query),
    order: parseOrder(typeof query.order === 'string' ? query.order : undefined),
    limit,
    offset: parseIntParam(query.offset, 'offset'),
  }
}

// ─── SQL building ─────────────────────────────────────────────────────────────

class Params {
  values: unknown[] = []
  add(v: unknown): string {
    this.values.push(v)
    return `$${this.values.length}`
  }
}

function buildCondition(node: FilterNode, alias: string, params: Params): string {
  if (node.kind !== 'cond') {
    const inner = node.children.map(c => buildCondition(c, alias, params))
    const joined = inner.length ? `(${inner.join(node.kind === 'or' ? ' OR ' : ' AND ')})` : (node.kind === 'or' ? 'false' : 'true')
    return node.negate ? `NOT ${joined}` : joined
  }

  const col = `${quoteIdent(alias)}.${ident(node.column, 'column name')}`
  let sql: string
  switch (node.operator) {
    case 'in': {
      const arr = node.value as string[]
      sql = arr.length === 0 ? 'false' : `${col} IN (${arr.map(v => params.add(v)).join(', ')})`
      break
    }
    case 'is':
      sql = `${col} IS ${String(node.value).toUpperCase()}`
      break
    default:
      sql = `${col} ${OPERATORS[node.operator]} ${params.add(node.value)}`
  }
  return node.negate ? `NOT (${sql})` : sql
}

function buildWhere(filters: FilterNode[], alias: string, params: Params): string {
  if (filters.length === 0) return ''
  return `WHERE ${filters.map(f => buildCondition(f, alias, params)).join(' AND ')}`
}

function buildOrder(order: OrderItem[], alias: string): string {
  if (!order.length) return ''
  return 'ORDER BY ' + order.map(o => {
    let s = `${quoteIdent(alias)}.${ident(o.column)} ${o.ascending ? 'ASC' : 'DESC'}`
    if (o.nullsFirst !== undefined) s += o.nullsFirst ? ' NULLS FIRST' : ' NULLS LAST'
    return s
  }).join(', ')
}

function findRelationship(fks: ForeignKey[], table: string, relation: string, hint?: string):
  { fk: ForeignKey; direction: 'many-to-one' | 'one-to-many' } {
  const candidates: { fk: ForeignKey; direction: 'many-to-one' | 'one-to-many' }[] = []
  for (const fk of fks) {
    if (fk.table === table && fk.foreignTable === relation) candidates.push({ fk, direction: 'many-to-one' })
    else if (fk.foreignTable === table && fk.table === relation) candidates.push({ fk, direction: 'one-to-many' })
  }
  const matches = hint
    ? candidates.filter(c => c.fk.name === hint || c.fk.columns.includes(hint))
    : candidates
  if (matches.length === 0) {
    throw new BadRequestError(`Could not find a relationship between "${table}" and "${relation}"`, 'PGRST200')
  }
  if (matches.length > 1) {
    throw new BadRequestError(
      `More than one relationship found between "${table}" and "${relation}". Use a hint, e.g. ${relation}!${matches[0].fk.name}(...)`,
      'PGRST201'
    )
  }
  return matches[0]
}

async function buildSelectList(
  schema: string,
  table: string,
  items: SelectItem[],
  alias: string,
  depth: number
): Promise<string> {
  const S = quoteIdent(schema)
  const parts: string[] = []
  for (const item of items) {
    if (item.kind === 'star') {
      parts.push(`${quoteIdent(alias)}.*`)
    } else if (item.kind === 'column') {
      let expr = `${quoteIdent(alias)}.${ident(item.column!, 'column name')}`
      if (item.cast) expr = `${expr}::${item.cast}`
      const out = item.alias ?? item.column!
      parts.push(`${expr} AS ${ident(out)}`)
    } else {
      if (depth > 3) throw new BadRequestError('Embedding is limited to 3 levels')
      const relation = assertIdentifier(item.relation!, 'relation')
      const fks = await getForeignKeys(schema)
      const { fk, direction } = findRelationship(fks, table, relation, item.hint)
      const childAlias = `_t${depth + 1}`
      const childCols = await buildSelectList(schema, relation, item.children ?? [{ kind: 'star' }], childAlias, depth + 1)
      const join = fk.columns.map((c, i) => {
        const fc = fk.foreignColumns[i]
        return direction === 'many-to-one'
          ? `${quoteIdent(childAlias)}.${quoteIdent(fc)} = ${quoteIdent(alias)}.${quoteIdent(c)}`
          : `${quoteIdent(childAlias)}.${quoteIdent(c)} = ${quoteIdent(alias)}.${quoteIdent(fc)}`
      }).join(' AND ')
      const sub = `SELECT ${childCols} FROM ${S}.${quoteIdent(relation)} AS ${quoteIdent(childAlias)} WHERE ${join}`
      const expr = direction === 'many-to-one'
        ? `(SELECT to_jsonb(_e) FROM (${sub} LIMIT 1) _e)`
        : `(SELECT coalesce(jsonb_agg(_e), '[]'::jsonb) FROM (${sub}) _e)`
      parts.push(`${expr} AS ${ident(item.alias ?? relation)}`)
    }
  }
  return parts.join(', ')
}

async function assertTable(schema: string, table: string): Promise<void> {
  assertIdentifier(table, 'table name')
  const meta = await getTableMeta(schema, table)
  if (!meta.exists) throw new NotFoundError(`Table "${table}"`)
}

/** Convert JS values into bind parameters appropriate for the target column */
function toParam(value: unknown, udt: string | undefined): unknown {
  if (value === undefined) return null
  if (udt === 'json' || udt === 'jsonb') return value === null ? null : JSON.stringify(value)
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
    return JSON.stringify(value)
  }
  return value
}

// ─── Operations ───────────────────────────────────────────────────────────────

export interface SelectResult { rows: Record<string, unknown>[]; count: number | null }

export async function selectRows(
  client: pg.ClientBase,
  schema: string,
  table: string,
  req: ParsedRequest,
  opts: { count?: boolean } = {}
): Promise<SelectResult> {
  await assertTable(schema, table)
  const alias = '_t0'
  const from = `${quoteIdent(schema)}.${quoteIdent(table)} AS ${quoteIdent(alias)}`
  const cols = await buildSelectList(schema, table, req.select, alias, 0)

  const params = new Params()
  const where = buildWhere(req.filters, alias, params)
  const order = buildOrder(req.order, alias)
  const limit = req.limit !== undefined ? `LIMIT ${req.limit}` : ''
  const offset = req.offset ? `OFFSET ${req.offset}` : ''

  const result = await client.query(`SELECT ${cols} FROM ${from} ${where} ${order} ${limit} ${offset}`, params.values)

  let count: number | null = null
  if (opts.count) {
    const cparams = new Params()
    const cwhere = buildWhere(req.filters, alias, cparams)
    const c = await client.query<{ count: number }>(`SELECT count(*)::bigint AS count FROM ${from} ${cwhere}`, cparams.values)
    count = Number(c.rows[0].count)
  }
  return { rows: result.rows, count }
}

export interface InsertOptions {
  upsert?: 'merge' | 'ignore'
  onConflict?: string[]
  returning?: boolean
  select?: SelectItem[]
}

export async function insertRows(
  client: pg.ClientBase,
  schema: string,
  table: string,
  rows: Record<string, unknown>[],
  opts: InsertOptions = {}
): Promise<Record<string, unknown>[]> {
  await assertTable(schema, table)
  if (rows.length === 0) return []
  if (rows.some(r => r === null || typeof r !== 'object' || Array.isArray(r))) {
    throw new BadRequestError('Each row must be a JSON object')
  }

  const meta = await getColumnMeta(schema, table)
  const columns = [...new Set(rows.flatMap(r => Object.keys(r)))]
  columns.forEach(c => assertIdentifier(c, 'column name'))

  const params = new Params()
  const target = `${quoteIdent(schema)}.${quoteIdent(table)}`
  let sql: string
  if (columns.length === 0) {
    sql = `INSERT INTO ${target} DEFAULT VALUES`
    if (rows.length > 1) {
      // DEFAULT VALUES only inserts one row at a time
      const out: Record<string, unknown>[] = []
      for (let i = 0; i < rows.length; i++) {
        const r = await client.query(`${sql} RETURNING *`)
        out.push(r.rows[0])
      }
      return out
    }
  } else {
    const valuesSql = rows.map(r =>
      `(${columns.map(c => (c in r ? params.add(toParam(r[c], meta.get(c)?.udt)) : 'DEFAULT')).join(', ')})`
    ).join(', ')
    sql = `INSERT INTO ${target} (${columns.map(c => quoteIdent(c)).join(', ')}) VALUES ${valuesSql}`
  }

  if (opts.upsert) {
    const conflict = opts.onConflict?.length ? opts.onConflict : await getPrimaryKey(schema, table)
    if (!conflict.length) throw new BadRequestError('Upsert requires on_conflict columns or a primary key')
    conflict.forEach(c => assertIdentifier(c, 'on_conflict column'))
    const conflictSql = `(${conflict.map(c => quoteIdent(c)).join(', ')})`
    const updatable = columns.filter(c => !conflict.includes(c))
    if (opts.upsert === 'ignore' || updatable.length === 0) {
      sql += ` ON CONFLICT ${conflictSql} DO NOTHING`
    } else {
      sql += ` ON CONFLICT ${conflictSql} DO UPDATE SET ${updatable.map(c => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`).join(', ')}`
    }
  }

  if (opts.returning === false) {
    await client.query(sql, params.values)
    return []
  }
  const result = await client.query(`${sql} RETURNING *`, params.values)
  return result.rows
}

export async function updateRows(
  client: pg.ClientBase,
  schema: string,
  table: string,
  data: Record<string, unknown>,
  filters: FilterNode[]
): Promise<Record<string, unknown>[]> {
  await assertTable(schema, table)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new BadRequestError('Body must be a JSON object')
  const columns = Object.keys(data)
  if (columns.length === 0) throw new BadRequestError('No data provided')
  if (filters.length === 0) throw new BadRequestError('Filters are required for UPDATE (to prevent full-table updates)')
  columns.forEach(c => assertIdentifier(c, 'column name'))

  const meta = await getColumnMeta(schema, table)
  const params = new Params()
  const alias = '_t0'
  const setSql = columns.map(c => `${quoteIdent(c)} = ${params.add(toParam(data[c], meta.get(c)?.udt))}`).join(', ')
  const where = buildWhere(filters, alias, params)
  const result = await client.query(
    `UPDATE ${quoteIdent(schema)}.${quoteIdent(table)} AS ${quoteIdent(alias)} SET ${setSql} ${where} RETURNING ${quoteIdent(alias)}.*`,
    params.values
  )
  return result.rows
}

export async function deleteRows(
  client: pg.ClientBase,
  schema: string,
  table: string,
  filters: FilterNode[]
): Promise<Record<string, unknown>[]> {
  await assertTable(schema, table)
  if (filters.length === 0) throw new BadRequestError('Filters are required for DELETE (to prevent full-table deletes)')
  const params = new Params()
  const alias = '_t0'
  const where = buildWhere(filters, alias, params)
  const result = await client.query(
    `DELETE FROM ${quoteIdent(schema)}.${quoteIdent(table)} AS ${quoteIdent(alias)} ${where} RETURNING ${quoteIdent(alias)}.*`,
    params.values
  )
  return result.rows
}

/** Call a Postgres function with named arguments: POST /rpc/fn { "a": 1 } */
export async function callFunction(
  client: pg.ClientBase,
  schema: string,
  fnName: string,
  args: Record<string, unknown>
): Promise<unknown> {
  assertIdentifier(fnName, 'function name')
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new BadRequestError('RPC body must be a JSON object of named arguments')

  const fns = (await listFunctions(schema)).filter(f => f.name === fnName)
  if (fns.length === 0) throw new NotFoundError(`Function "${fnName}"`)

  const argNames = Object.keys(args)
  argNames.forEach(a => assertIdentifier(a, 'argument name'))
  // Pick the overload whose named arguments cover what was passed
  const fn = fns.find(f => argNames.every(a => f.arg_names.includes(a))) ?? fns[0]

  const params = new Params()
  const argSql = argNames.map(name => {
    const idx = fn.arg_names.indexOf(name)
    const type = fn.arg_types[idx]
    const v = args[name]
    const param = type === 'json' || type === 'jsonb' ? JSON.stringify(v) : toParam(v, undefined)
    return `${quoteIdent(name)} => ${params.add(param)}`
  }).join(', ')

  const call = `${quoteIdent(schema)}.${quoteIdent(fnName)}(${argSql})`
  if (fn.returns_set || fn.returns_composite) {
    const result = await client.query(`SELECT * FROM ${call}`, params.values)
    if (!fn.returns_set) return result.rows[0] ?? null
    // SETOF scalar comes back as single-column rows named after the function
    if (!fn.returns_composite) return result.rows.map(r => r[fnName])
    return result.rows
  }
  const result = await client.query(`SELECT ${call} AS result`, params.values)
  if (fn.return_type === 'void') return null
  return result.rows[0]?.result ?? null
}
