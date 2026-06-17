import pg from 'pg'
import { config } from '../config.js'

const { Pool } = pg

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
})

pool.on('error', (err) => {
  console.error('[db] Unexpected pool error:', err)
})

// ─── Query helpers ────────────────────────────────────────────────────────────

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values?: unknown[]
): Promise<pg.QueryResult<T>> {
  const start = Date.now()
  const result = await pool.query<T>(text, values)
  if (config.isDev()) {
    console.debug(`[db] query(${Date.now() - start}ms): ${text.slice(0, 80)}`)
  }
  return result
}

/** Return all rows */
export async function queryRows<T extends pg.QueryResultRow>(
  text: string,
  values?: unknown[]
): Promise<T[]> {
  const result = await query<T>(text, values)
  return result.rows
}

/** Return first row or null */
export async function queryOne<T extends pg.QueryResultRow>(
  text: string,
  values?: unknown[]
): Promise<T | null> {
  const result = await query<T>(text, values)
  return result.rows[0] ?? null
}

/** Run multiple queries in a transaction */
export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export async function testConnection(): Promise<void> {
  const result = await queryOne<{ now: string }>('SELECT now()')
  console.log('[db] Connected — server time:', result?.now)
}
