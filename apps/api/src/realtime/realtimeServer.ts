import { WebSocketServer, WebSocket } from 'ws'
import type { IncomingMessage, Server } from 'http'
import pg from 'pg'
import { config } from '../config.js'
import { verifyToken } from '../auth/authService.js'

const { Client } = pg

interface RealtimeClient {
  ws: WebSocket
  projectId: string
  subscriptions: Set<string> // "schema:table" or "*"
}

const clients = new Map<string, RealtimeClient>()

// ─── WebSocket Server ─────────────────────────────────────────────────────────

export function attachRealtimeServer(httpServer: Server): void {
  const wss = new WebSocketServer({ server: httpServer, path: '/realtime/v1/websocket' })

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    // Parse project_id and apikey from query string
    const url = new URL(req.url ?? '/', `http://localhost`)
    const projectId = url.searchParams.get('project_id')
    const apikey = url.searchParams.get('apikey') ?? ''

    if (!projectId) {
      ws.close(4001, 'project_id required')
      return
    }

    // Validate token
    try {
      verifyToken(apikey)
    } catch {
      ws.close(4001, 'Unauthorized')
      return
    }

    const clientId = Math.random().toString(36).slice(2)
    const client: RealtimeClient = { ws, projectId, subscriptions: new Set() }
    clients.set(clientId, client)

    ws.send(JSON.stringify({ type: 'connected', clientId }))

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString())
        handleClientMessage(clientId, msg)
      } catch {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }))
      }
    })

    ws.on('close', () => {
      clients.delete(clientId)
    })

    ws.on('error', (err) => {
      console.error('[realtime] ws error:', err)
      clients.delete(clientId)
    })
  })

  // Start the pg LISTEN loop
  startReplicationListener()
  console.log('[realtime] WebSocket server attached')
}

function handleClientMessage(clientId: string, msg: Record<string, unknown>): void {
  const client = clients.get(clientId)
  if (!client) return

  if (msg.type === 'subscribe') {
    const table = (msg.table as string) ?? '*'
    const schema = (msg.schema as string) ?? 'public'
    client.subscriptions.add(`${schema}:${table}`)
    client.ws.send(JSON.stringify({ type: 'subscribed', schema, table }))
  }

  if (msg.type === 'unsubscribe') {
    const table = (msg.table as string) ?? '*'
    const schema = (msg.schema as string) ?? 'public'
    client.subscriptions.delete(`${schema}:${table}`)
    client.ws.send(JSON.stringify({ type: 'unsubscribed', schema, table }))
  }
}

// ─── PostgreSQL LISTEN/NOTIFY listener ───────────────────────────────────────
// Tables use a trigger to NOTIFY on INSERT/UPDATE/DELETE
// This is a lighter-weight alternative to logical replication for v1

export async function startReplicationListener(): Promise<void> {
  const pgClient = new Client({ connectionString: config.databaseUrl })

  try {
    await pgClient.connect()
    await pgClient.query('LISTEN supabase_lite_changes')
    console.log('[realtime] Listening for pg NOTIFY on channel: supabase_lite_changes')

    pgClient.on('notification', (notification) => {
      if (notification.channel !== 'supabase_lite_changes') return
      try {
        const payload = JSON.parse(notification.payload ?? '{}')
        broadcastChange(payload)
      } catch {
        console.error('[realtime] Failed to parse notification payload')
      }
    })

    pgClient.on('error', async (err) => {
      console.error('[realtime] pg listener error, reconnecting in 5s:', err.message)
      setTimeout(startReplicationListener, 5000)
    })
  } catch (err) {
    console.error('[realtime] Could not connect listener, retrying in 5s:', err)
    setTimeout(startReplicationListener, 5000)
  }
}

function broadcastChange(payload: {
  schema: string
  table: string
  type: 'INSERT' | 'UPDATE' | 'DELETE'
  old_record: unknown
  new_record: unknown
  project_id?: string
}): void {
  const channelKey = `${payload.schema}:${payload.table}`

  for (const [, client] of clients) {
    if (payload.project_id && client.projectId !== payload.project_id) continue

    const subscribed =
      client.subscriptions.has(channelKey) ||
      client.subscriptions.has(`${payload.schema}:*`) ||
      client.subscriptions.has('*:*')

    if (!subscribed) continue

    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify({
        type: 'broadcast',
        payload,
      }))
    }
  }
}

// ─── SQL helper: create notify trigger for a table ───────────────────────────

export function buildNotifyTriggerSQL(schema: string, table: string): string {
  const fnName = `notify_${schema}_${table}_changes`
  return `
    CREATE OR REPLACE FUNCTION ${fnName}()
    RETURNS TRIGGER AS $$
    DECLARE
      payload JSONB;
    BEGIN
      payload = jsonb_build_object(
        'schema', TG_TABLE_SCHEMA,
        'table', TG_TABLE_NAME,
        'type', TG_OP,
        'old_record', CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE row_to_json(OLD)::JSONB END,
        'new_record', CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE row_to_json(NEW)::JSONB END
      );
      PERFORM pg_notify('supabase_lite_changes', payload::TEXT);
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS ${table}_notify_trigger ON ${schema}.${table};
    CREATE TRIGGER ${table}_notify_trigger
      AFTER INSERT OR UPDATE OR DELETE ON ${schema}.${table}
      FOR EACH ROW EXECUTE FUNCTION ${fnName}();
  `
}
