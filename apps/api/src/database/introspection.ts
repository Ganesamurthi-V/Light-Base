import { queryRows, queryOne } from './pool.js'
import { friendlyRoleName } from '../projects/roles.js'
import type { RLSPolicy, TableColumn, TableInfo } from '@supabase-lite/core'

// Small TTL cache — schema changes made through the SQL editor show up within seconds
const cache = new Map<string, { value: unknown; at: number }>()
const TTL_MS = 3_000

async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T
  const value = await fn()
  cache.set(key, { value, at: Date.now() })
  return value
}

export function invalidateSchemaCache(schema: string): void {
  for (const k of cache.keys()) if (k.includes(`|${schema}|`)) cache.delete(k)
}

// ─── Columns ──────────────────────────────────────────────────────────────────

export interface ColumnMeta { name: string; type: string; udt: string; nullable: boolean }

export function getColumnMeta(schema: string, table: string): Promise<Map<string, ColumnMeta>> {
  return cached(`cols|${schema}|${table}`, async () => {
    const rows = await queryRows<{ name: string; type: string; udt: string; nullable: boolean }>(`
      SELECT a.attname AS name,
             format_type(a.atttypid, a.atttypmod) AS type,
             t.typname AS udt,
             NOT a.attnotnull AS nullable
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_type t ON t.oid = a.atttypid
      WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY a.attnum`, [schema, table])
    return new Map(rows.map(r => [r.name, r]))
  })
}

export function getPrimaryKey(schema: string, table: string): Promise<string[]> {
  return cached(`pk|${schema}|${table}`, async () => {
    const rows = await queryRows<{ column_name: string }>(`
      SELECT a.attname AS column_name
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
      WHERE i.indisprimary AND n.nspname = $1 AND c.relname = $2
      ORDER BY array_position(i.indkey, a.attnum)`, [schema, table])
    return rows.map(r => r.column_name)
  })
}

export interface TableMeta { exists: boolean; kind: string | null; rlsEnabled: boolean }

export function getTableMeta(schema: string, table: string): Promise<TableMeta> {
  return cached(`meta|${schema}|${table}`, async () => {
    const row = await queryOne<{ relkind: string; relrowsecurity: boolean }>(`
      SELECT c.relkind, c.relrowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r','v','m','p','f')`, [schema, table])
    return { exists: !!row, kind: row?.relkind ?? null, rlsEnabled: row?.relrowsecurity ?? false }
  })
}

// ─── Foreign keys (for resource embedding) ──────────────────────────────────

export interface ForeignKey {
  name: string
  table: string
  columns: string[]
  foreignTable: string
  foreignColumns: string[]
}

export function getForeignKeys(schema: string): Promise<ForeignKey[]> {
  return cached(`fks|${schema}|`, async () => {
    return queryRows<ForeignKey>(`
      SELECT con.conname AS name,
             cl.relname AS table,
             ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord)
                   JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum ORDER BY k.ord)::text[] AS columns,
             fcl.relname AS "foreignTable",
             ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord)
                   JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum ORDER BY k.ord)::text[] AS "foreignColumns"
      FROM pg_constraint con
      JOIN pg_class cl ON cl.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = cl.relnamespace
      JOIN pg_class fcl ON fcl.oid = con.confrelid
      JOIN pg_namespace fn ON fn.oid = fcl.relnamespace
      WHERE con.contype = 'f' AND n.nspname = $1 AND fn.nspname = $1`, [schema])
  })
}

// ─── Tables (dashboard / OpenAPI) ────────────────────────────────────────────

export async function listTables(schema: string): Promise<TableInfo[]> {
  const tables = await queryRows<{ name: string; kind: string; rls: boolean; rows: number; comment: string | null; realtime: boolean }>(`
    SELECT c.relname AS name,
           c.relkind AS kind,
           c.relrowsecurity AS rls,
           greatest(coalesce(s.n_live_tup, c.reltuples::bigint, 0), 0)::bigint AS rows,
           obj_description(c.oid, 'pg_class') AS comment,
           EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = '__sl_realtime') AS realtime
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
    WHERE n.nspname = $1 AND c.relkind IN ('r','v','m','p')
    ORDER BY c.relname`, [schema])

  const cols = await queryRows<{
    table_name: string; name: string; type: string; udt: string; nullable: boolean
    default_value: string | null; is_identity: boolean; is_pk: boolean; is_unique: boolean
  }>(`
    SELECT c.relname AS table_name,
           a.attname AS name,
           format_type(a.atttypid, a.atttypmod) AS type,
           t.typname AS udt,
           NOT a.attnotnull AS nullable,
           pg_get_expr(d.adbin, d.adrelid) AS default_value,
           a.attidentity <> '' AS is_identity,
           EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY(i.indkey)) AS is_pk,
           EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisunique AND i.indnatts = 1 AND i.indkey[0] = a.attnum) AS is_unique
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    WHERE n.nspname = $1 AND c.relkind IN ('r','v','m','p') AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum`, [schema])

  const byTable = new Map<string, TableColumn[]>()
  for (const c of cols) {
    if (!byTable.has(c.table_name)) byTable.set(c.table_name, [])
    byTable.get(c.table_name)!.push({
      name: c.name,
      type: c.type,
      udt_name: c.udt,
      nullable: c.nullable,
      default_value: c.default_value,
      is_primary_key: c.is_pk,
      is_unique: c.is_unique || c.is_pk,
      is_identity: c.is_identity,
    })
  }

  return tables.map(t => ({
    schema,
    name: t.name,
    columns: byTable.get(t.name) ?? [],
    row_count: Number(t.rows),
    rls_enabled: t.rls,
    realtime_enabled: t.realtime,
    comment: t.comment,
    ...(t.kind !== 'r' && t.kind !== 'p' ? { kind: t.kind === 'v' ? 'view' : 'materialized_view' } : {}),
  }))
}

// ─── Policies ─────────────────────────────────────────────────────────────────

export async function listPolicies(schema: string, table?: string): Promise<RLSPolicy[]> {
  const rows = await queryRows<{
    tablename: string; policyname: string; permissive: string; roles: string[]; cmd: string
    qual: string | null; with_check: string | null
  }>(`
    SELECT tablename, policyname, permissive, roles::text[] AS roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = $1 AND ($2::text IS NULL OR tablename = $2)
    ORDER BY tablename, policyname`, [schema, table ?? null])

  return rows.map(r => ({
    table_name: r.tablename,
    name: r.policyname,
    command: r.cmd as RLSPolicy['command'],
    permissive: r.permissive === 'PERMISSIVE',
    roles: r.roles.map(role => friendlyRoleName(schema, role)),
    using_expression: r.qual,
    check_expression: r.with_check,
  }))
}

// ─── Functions (RPC) ──────────────────────────────────────────────────────────

export interface FunctionInfo {
  name: string
  arguments: string
  arg_names: string[]
  arg_types: string[]
  return_type: string
  returns_set: boolean
  returns_composite: boolean
  language: string
  volatility: string
  security_definer: boolean
}

export function listFunctions(schema: string): Promise<FunctionInfo[]> {
  return cached(`fns|${schema}|`, () => queryRows<FunctionInfo>(`
    SELECT p.proname AS name,
           pg_get_function_arguments(p.oid) AS arguments,
           coalesce(p.proargnames[1:p.pronargs], ARRAY[]::text[])::text[] AS arg_names,
           ARRAY(SELECT format_type(t, NULL) FROM unnest(p.proargtypes) t)::text[] AS arg_types,
           format_type(p.prorettype, NULL) AS return_type,
           p.proretset AS returns_set,
           (rt.typtype = 'c' OR (rt.typname = 'record')) AS returns_composite,
           l.lanname AS language,
           CASE p.provolatile WHEN 'i' THEN 'immutable' WHEN 's' THEN 'stable' ELSE 'volatile' END AS volatility,
           p.prosecdef AS security_definer
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_type rt ON rt.oid = p.prorettype
    JOIN pg_language l ON l.oid = p.prolang
    WHERE n.nspname = $1 AND p.prokind = 'f' AND rt.typname <> 'trigger'
    ORDER BY p.proname`, [schema]))
}
