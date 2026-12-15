import { WebSocketServer, WebSocket } from 'ws'
import type { IncomingMessage, Server } from 'http'
import pg from 'pg'
import { config } from '../config.js'
import { loadProject } from '../middleware/resolveProject.js'
import { resolveRequestContext } from '../middleware/apiContext.js'
import type { RequestContext } from '../middleware/apiContext.js'
import { withProjectRole } from '../database/projectDb.js'
import { getPrimaryKey, getTableMeta } from '../database/introspection.js'
import { quoteIdent } from '../lib/sql.js'
import { pool, queryOne } from '../database/pool.js'
import { parseCondition } from '../database/queryEngine.js'
import type { Project, RealtimeChangeType } from '@supabase-lite/core'

/*
 * Protocol (JSON messages over /realtime/v1/websocket?project_id=…&apikey=…[&token=<user jwt>])
 *
 *  client → server
 *    { type: 'subscribe',   id?, table, event?: '*'|'INSERT'|'UPDATE'|'DELETE', filter?: 'col=eq.value' }
 *    { type: 'unsubscribe', id }                 (or { table, event } for legacy clients)
 *    { type: 'access_token', token }             switch identity after sign-in / refresh
 *    { type: 'ping' }
 *
 *  server → client
 *    { type: 'connected', clientId, role }
 *    { type: 'subscribed', id, table, event }  /  { type: 'unsubscribed', id }
 *    { type: 'change', ids: [...], payload: { schema, table, type, old_record, new_record, commit_timestamp } }
 *    { type: 'error', message }  /  { type: 'pong' }
 *
 * Tables emit changes once realtime is enabled for them (dashboard → Realtime).
 */

const { Client } = pg
const CHANNEL = 'supabase_lite_changes'

interface Subscription {
  id: string
  table: string
  event: '*' | RealtimeChangeType
  filter?: { column: string; value: string }
}

interface RealtimeClient {
  id: string
  ws: WebSocket
  project: Project
  apikey: string | undefined
  ctx: RequestContext
  subscriptions: Map<string, Subscription>
  alive: boolean
}

interface ChangePayload {
  schema: string
  table: string
  type: RealtimeChangeType
  old_record: Record<string, unknown> | null
  new_record: Record<string, unknown> | null
  commit_timestamp: string
  truncated?: boolean
}

const clients = new Map<string, RealtimeClient>()
let listener: pg.Client | null = null
let stopping = false

export function realtimeStats(projectId?: string): { connections: number; subscriptions: number } {
  let connections = 0
  let subscriptions = 0
  for (const c of clients.values()) {
    if (projectId && c.project.id !== projectId) continue
    connections++
    subscriptions += c.subscriptions.size
  }
  return { connections, subscriptions }
}

function send(ws: WebSocket, msg: unknown): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
}

// ─── WebSocket Server ─────────────────────────────────────────────────────────

export function attachRealtimeServer(httpServer: Server): WebSocketServer {
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/realtime/v1/websocket',
    maxPayload: 64 * 1024,
    verifyClient: (info, cb) => {
      authenticate(info.req)
        .then(() => cb(true))
        .catch((err) => cb(false, 401, err?.message ?? 'Unauthorized'))
    },
  })

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const auth = (req as any).__realtime as { project: Project; ctx: RequestContext; apikey?: string }
    const id = Math.random().toString(36).slice(2) + Date.now().toString(36)
    const client: RealtimeClient = {
      id, ws, project: auth.project, apikey: auth.apikey, ctx: auth.ctx, subscriptions: new Map(), alive: true,
    }
    clients.set(id, client)
    send(ws, { type: 'connected', clientId: id, role: client.ctx.role })

    ws.on('pong', () => { client.alive = true })
    ws.on('message', (raw) => {
      let msg: Record<string, unknown>
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        return send(ws, { type: 'error', message: 'Invalid JSON' })
      }
      handleClientMessage(client, msg).catch(err => send(ws, { type: 'error', message: err?.message ?? 'Error' }))
    })
    ws.on('close', () => clients.delete(id))
    ws.on('error', () => clients.delete(id))
  })

  // Drop dead connections
  const heartbeat = setInterval(() => {
    for (const c of clients.values()) {
      if (!c.alive) {
        c.ws.terminate()
        clients.delete(c.id)
        continue
      }
      c.alive = false
      c.ws.ping()
    }
  }, 30_000)
  heartbeat.unref()
  wss.on('close', () => clearInterval(heartbeat))

  startListener()
  console.log('[realtime] WebSocket server attached at /realtime/v1/websocket')
  return wss
}

async function authenticate(req: IncomingMessage): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const projectId = url.searchParams.get('project_id') ?? ''
  const project = await loadProject(projectId)
  if (!project) throw new Error('Unknown project')
  const apikey = url.searchParams.get('apikey') ?? (req.headers.apikey as string | undefined) ?? undefined
  const token = url.searchParams.get('token') ?? undefined
  const ctx = await resolveRequestContext(project, apikey || undefined, token || undefined)
  ;(req as any).__realtime = { project, ctx, apikey: apikey || undefined }
}

async function handleClientMessage(client: RealtimeClient, msg: Record<string, unknown>): Promise<void> {
  switch (msg.type) {
    case 'ping':
      return send(client.ws, { type: 'pong' })

    case 'access_token': {
      const token = typeof msg.token === 'string' && msg.token ? msg.token : undefined
      // Re-check the project in case keys were rotated
      const project = await loadProject(client.project.id)
      if (!project) return client.ws.close(4004, 'Project deleted')
      client.project = project
      client.ctx = await resolveRequestContext(project, client.apikey, token)
      return send(client.ws, { type: 'access_token_updated', role: client.ctx.role })
    }

    case 'subscribe': {
      const table = String(msg.table ?? '')
      if (!/^[a-zA-Z_][a-zA-Z0-9_$]*$/.test(table) && table !== '*') throw new Error('Invalid table name')
      const event = String(msg.event ?? '*').toUpperCase() as Subscription['event']
      if (!['*', 'INSERT', 'UPDATE', 'DELETE'].includes(event)) throw new Error('Invalid event')
      let filter: Subscription['filter']
      if (typeof msg.filter === 'string' && msg.filter) {
        const eq = msg.filter.indexOf('=')
        const cond = parseCondition(msg.filter.slice(0, eq), msg.filter.slice(eq + 1))
        if (cond.kind !== 'cond' || cond.operator !== 'eq' || cond.negate) throw new Error('Only eq filters are supported, e.g. "room_id=eq.5"')
        filter = { column: cond.column, value: String(cond.value) }
      }
      if (client.subscriptions.size >= 100) throw new Error('Too many subscriptions on this connection')
      const id = typeof msg.id === 'string' && msg.id ? msg.id : `${table}:${event}:${filter ? `${filter.column}=${filter.value}` : ''}`
      client.subscriptions.set(id, { id, table, event, filter })
      return send(client.ws, { type: 'subscribed', id, table, event, schema: 'public' })
    }

    case 'unsubscribe': {
      if (typeof msg.id === 'string') {
        client.subscriptions.delete(msg.id)
        return send(client.ws, { type: 'unsubscribed', id: msg.id })
      }
      // legacy: by table
      for (const [id, s] of client.subscriptions) if (s.table === msg.table) client.subscriptions.delete(id)
      return send(client.ws, { type: 'unsubscribed', table: msg.table })
    }

    default:
      throw new Error(`Unknown message type: ${String(msg.type)}`)
  }
}

// ─── PostgreSQL LISTEN/NOTIFY listener ───────────────────────────────────────

export async function startListener(): Promise<void> {
  if (stopping) return
  const pgClient = new Client({ connectionString: config.databaseUrl })
  const retry = () => {
    if (stopping) return
    listener = null
    setTimeout(startListener, 5000)
  }
  try {
    await pgClient.connect()
    await pgClient.query(`LISTEN ${CHANNEL}`)
    listener = pgClient
    console.log(`[realtime] Listening for pg NOTIFY on channel: ${CHANNEL}`)

    pgClient.on('notification', (n) => {
      if (n.channel !== CHANNEL || !n.payload) return
      try {
        const payload = JSON.parse(n.payload) as ChangePayload
        dispatch(payload).catch(err => console.error('[realtime] dispatch error:', err.message))
      } catch {
        console.error('[realtime] Failed to parse notification payload')
      }
    })
    pgClient.on('error', (err) => {
      console.error('[realtime] listener error, reconnecting in 5s:', err.message)
      pgClient.end().catch(() => {})
      retry()
    })
    pgClient.on('end', () => { if (listener === pgClient) retry() })
  } catch (err: any) {
    console.error('[realtime] Could not connect listener, retrying in 5s:', err?.message ?? err)
    pgClient.end().catch(() => {})
    retry()
  }
}

export async function stopRealtime(): Promise<void> {
  stopping = true
  for (const c of clients.values()) c.ws.close(1001, 'Server shutting down')
  clients.clear()
  await listener?.end().catch(() => {})
}

function matchingSubscriptions(client: RealtimeClient, p: ChangePayload): string[] {
  const ids: string[] = []
  for (const s of client.subscriptions.values()) {
    if (s.table !== '*' && s.table !== p.table) continue
    if (s.event !== '*' && s.event !== p.type) continue
    if (s.filter) {
      const rec = p.new_record ?? p.old_record
      if (!rec || String(rec[s.filter.column]) !== s.filter.value) continue
    }
    ids.push(s.id)
  }
  return ids
}

/** Can this client's role see the given row? (enforces SELECT privileges + RLS) */
async function canSeeRow(client: RealtimeClient, table: string, record: Record<string, unknown>, pk: string[]): Promise<boolean> {
  if (pk.length === 0) return false
  try {
    return await withProjectRole(client.project, client.ctx, async (db) => {
      const where = pk.map((c, i) => `${quoteIdent(c)} = $${i + 1}`).join(' AND ')
      const r = await db.query(
        `SELECT 1 FROM ${quoteIdent(client.project.db_schema)}.${quoteIdent(table)} WHERE ${where} LIMIT 1`,
        pk.map(c => record[c])
      )
      return (r.rowCount ?? 0) > 0
    }, { statementTimeoutMs: 2000 })
  } catch {
    return false
  }
}

async function roleHasSelect(client: RealtimeClient, table: string): Promise<boolean> {
  if (client.ctx.role === 'service_role') return true
  try {
    return await withProjectRole(client.project, client.ctx, async (db) => {
      const r = await db.query<{ ok: boolean }>(
        `SELECT has_table_privilege(current_user, $1, 'SELECT') AS ok`,
        [`${quoteIdent(client.project.db_schema)}.${quoteIdent(table)}`]
      )
      return r.rows[0]?.ok ?? false
    }, { statementTimeoutMs: 2000 })
  } catch {
    return false
  }
}

async function dispatch(p: ChangePayload): Promise<void> {
  const targets = [...clients.values()].filter(c => c.project.db_schema === p.schema)
  if (targets.length === 0) return

  const meta = await getTableMeta(p.schema, p.table)
  const pk = await getPrimaryKey(p.schema, p.table)

  await Promise.all(targets.map(async (client) => {
    const ids = matchingSubscriptions(client, p)
    if (ids.length === 0) return

    let payload: ChangePayload = { ...p, schema: 'public' }
    if (client.ctx.role !== 'service_role') {
      if (!(await roleHasSelect(client, p.table))) return
      if (meta.rlsEnabled) {
        if (p.type === 'DELETE') {
          // The row is gone, so visibility cannot be checked: only reveal its key
          const old = p.old_record ?? {}
          payload = { ...payload, old_record: Object.fromEntries(pk.map(c => [c, old[c]])) }
        } else if (p.new_record && !(await canSeeRow(client, p.table, p.new_record, pk))) {
          return
        } else if (!p.new_record) {
          return // truncated payload on an RLS table: nothing safe to send
        }
      }
    }
    send(client.ws, { type: 'change', ids, payload })
  }))
}

// ─── Enable / disable realtime for a table ───────────────────────────────────

export async function setRealtimeEnabled(schema: string, table: string, enabled: boolean): Promise<void> {
  const exists = await queryOne('SELECT 1 FROM pg_tables WHERE schemaname = $1 AND tablename = $2', [schema, table])
  if (!exists) throw new Error(`Table "${table}" not found`)
  const target = `${quoteIdent(schema)}.${quoteIdent(table)}`
  await pool.query(`DROP TRIGGER IF EXISTS __sl_realtime ON ${target}`)
  if (enabled) {
    await pool.query(
      `CREATE TRIGGER __sl_realtime AFTER INSERT OR UPDATE OR DELETE ON ${target}
       FOR EACH ROW EXECUTE FUNCTION realtime.notify_changes()`
    )
  }
}
