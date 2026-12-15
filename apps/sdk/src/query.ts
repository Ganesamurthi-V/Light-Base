import type { Fetch, SLError } from './types.js'
import { parseError, networkError } from './fetch.js'

export interface QueryResponse<T> {
  data: T | null
  error: SLError | null
  count: number | null
  status: number
}

type Method = 'GET' | 'HEAD' | 'POST' | 'PATCH' | 'DELETE'
type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'is' | 'in' | 'cs' | 'cd'

function formatValue(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return `{${value.map(v => formatListItem(v)).join(',')}}`
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function formatListItem(v: unknown): string {
  const s = String(v)
  return /[,()"\s]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s
}

/**
 * Chainable, awaitable query builder (PostgREST style):
 *
 *   const { data, error } = await sl.from('todos').select('id,title').eq('done', false).order('id')
 *   await sl.from('todos').insert({ title: 'x' }).select()
 *   await sl.from('todos').update({ done: true }).eq('id', 1)
 *   await sl.from('todos').delete().eq('id', 1)
 */
export class QueryBuilder<T = Record<string, unknown>, R = T[]> implements PromiseLike<QueryResponse<R>> {
  private method: Method = 'GET'
  private params = new URLSearchParams()
  private headers: Record<string, string>
  private body: unknown = undefined
  private returnSingle: 'none' | 'single' | 'maybe' = 'none'
  private returnBody = true

  constructor(
    private readonly url: string,
    headers: Record<string, string>,
    private readonly fetchImpl: Fetch,
  ) {
    this.headers = { ...headers }
  }

  private addPrefer(value: string): void {
    const existing = this.headers['Prefer']
    this.headers['Prefer'] = existing ? `${existing},${value}` : value
  }

  // ─── Operations ──────────────────────────────────────────────────────────

  /** Choose columns. Also usable after insert/update/delete to return rows. */
  select(columns = '*', opts: { count?: 'exact'; head?: boolean } = {}): this {
    const cleaned = columns.replace(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/g, '')
    this.params.set('select', cleaned)
    if (opts.count) this.addPrefer(`count=${opts.count}`)
    if (opts.head) this.method = 'HEAD'
    if (this.method !== 'GET' && this.method !== 'HEAD') this.returnBody = true
    return this
  }

  insert(values: Partial<T> | Partial<T>[], opts: { defaultToNull?: boolean; returning?: 'minimal' | 'representation' } = {}): QueryBuilder<T, any> {
    this.method = 'POST'
    this.body = values
    if (opts.returning === 'minimal') {
      this.addPrefer('return=minimal')
      this.returnBody = false
    }
    return this as QueryBuilder<T, any>
  }

  upsert(values: Partial<T> | Partial<T>[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}): QueryBuilder<T, any> {
    this.method = 'POST'
    this.body = values
    this.addPrefer(`resolution=${opts.ignoreDuplicates ? 'ignore' : 'merge'}-duplicates`)
    if (opts.onConflict) this.params.set('on_conflict', opts.onConflict)
    return this as QueryBuilder<T, any>
  }

  update(values: Partial<T>): QueryBuilder<T, T[]> {
    this.method = 'PATCH'
    this.body = values
    return this as unknown as QueryBuilder<T, T[]>
  }

  delete(): QueryBuilder<T, any> {
    this.method = 'DELETE'
    this.addPrefer('return=representation')
    return this as QueryBuilder<T, any>
  }

  // ─── Filters ─────────────────────────────────────────────────────────────

  filter(column: string, operator: string, value: unknown): this {
    this.params.append(column, `${operator}.${formatValue(value)}`)
    return this
  }

  private op(column: string, op: FilterOp, value: unknown): this {
    return this.filter(column, op, value)
  }

  eq(column: string, value: unknown): this { return this.op(column, 'eq', value) }
  neq(column: string, value: unknown): this { return this.op(column, 'neq', value) }
  gt(column: string, value: unknown): this { return this.op(column, 'gt', value) }
  gte(column: string, value: unknown): this { return this.op(column, 'gte', value) }
  lt(column: string, value: unknown): this { return this.op(column, 'lt', value) }
  lte(column: string, value: unknown): this { return this.op(column, 'lte', value) }
  like(column: string, pattern: string): this { return this.op(column, 'like', pattern) }
  ilike(column: string, pattern: string): this { return this.op(column, 'ilike', pattern) }
  is(column: string, value: null | boolean): this { return this.op(column, 'is', value) }
  contains(column: string, value: unknown[] | Record<string, unknown>): this { return this.op(column, 'cs', value) }
  containedBy(column: string, value: unknown[] | Record<string, unknown>): this { return this.op(column, 'cd', value) }

  in(column: string, values: unknown[]): this {
    this.params.append(column, `in.(${values.map(formatListItem).join(',')})`)
    return this
  }

  not(column: string, operator: string, value: unknown): this {
    if (operator === 'in' && Array.isArray(value)) {
      this.params.append(column, `not.in.(${value.map(formatListItem).join(',')})`)
    } else {
      this.params.append(column, `not.${operator}.${formatValue(value)}`)
    }
    return this
  }

  /** e.g. .or('status.eq.active,priority.gt.3') */
  or(filters: string): this {
    this.params.append('or', `(${filters})`)
    return this
  }

  /** Shorthand for several eq filters */
  match(query: Record<string, unknown>): this {
    for (const [k, v] of Object.entries(query)) this.eq(k, v)
    return this
  }

  // ─── Modifiers ───────────────────────────────────────────────────────────

  order(column: string, opts: { ascending?: boolean; nullsFirst?: boolean } = {}): this {
    let value = `${column}.${opts.ascending === false ? 'desc' : 'asc'}`
    if (opts.nullsFirst !== undefined) value += opts.nullsFirst ? '.nullsfirst' : '.nullslast'
    const existing = this.params.get('order')
    this.params.set('order', existing ? `${existing},${value}` : value)
    return this
  }

  limit(count: number): this {
    this.params.set('limit', String(count))
    return this
  }

  range(from: number, to: number): this {
    this.params.set('offset', String(from))
    this.params.set('limit', String(to - from + 1))
    return this
  }

  /** Return exactly one row as an object (errors otherwise) */
  single(): QueryBuilder<T, T> {
    this.returnSingle = 'single'
    return this as unknown as QueryBuilder<T, T>
  }

  /** Return one row as an object, or null when there are none */
  maybeSingle(): QueryBuilder<T, T | null> {
    this.returnSingle = 'maybe'
    return this as unknown as QueryBuilder<T, T | null>
  }

  // ─── Execution ───────────────────────────────────────────────────────────

  async execute(): Promise<QueryResponse<R>> {
    const qs = this.params.toString()
    const url = qs ? `${this.url}?${qs}` : this.url
    const headers: Record<string, string> = { ...this.headers }
    if (this.body !== undefined) headers['Content-Type'] = 'application/json'

    try {
      const res = await this.fetchImpl(url, {
        method: this.method,
        headers,
        body: this.body !== undefined ? JSON.stringify(this.body) : undefined,
      })
      const range = res.headers.get('content-range')
      const total = range?.split('/')[1]
      const count = total && total !== '*' ? Number(total) : null

      if (!res.ok) return { data: null, error: await parseError(res), count, status: res.status }
      if (this.method === 'HEAD' || !this.returnBody) return { data: null, error: null, count, status: res.status }

      const text = await res.text()
      let data: any = text ? JSON.parse(text) : null
      // DELETE without representation returns { count }
      if (this.method === 'DELETE' && data && !Array.isArray(data) && 'count' in data) data = []
      // a single inserted object comes back as an object; normalise to an array
      if (this.method === 'POST' && data && !Array.isArray(data)) data = [data]

      if (this.returnSingle !== 'none') {
        const rows: unknown[] = Array.isArray(data) ? data : data ? [data] : []
        if (rows.length === 1) data = rows[0]
        else if (rows.length === 0 && this.returnSingle === 'maybe') data = null
        else {
          return {
            data: null,
            error: { message: `JSON object requested, multiple (or no) rows returned (${rows.length})`, code: 'PGRST116', status: 406 },
            count,
            status: 406,
          }
        }
      }
      return { data, error: null, count, status: res.status }
    } catch (e) {
      return { data: null, error: networkError(e), count: null, status: 0 }
    }
  }

  then<TResult1 = QueryResponse<R>, TResult2 = never>(
    onfulfilled?: ((value: QueryResponse<R>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected)
  }
}
