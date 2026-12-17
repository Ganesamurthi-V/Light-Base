import pg from 'pg'
import { config } from '../config.js'

const { Pool, types } = pg

// Return BIGINT / NUMERIC as JS numbers when safe, keep strings otherwise
types.setTypeParser(20, (v) => {
  const n = Number(v)
  return Number.isSafeInteger(n) ? n : v
})
types.setTypeParser(1700, (v) => {
  // A JS number holds up to 15 significant digits exactly
  const digits = v.replace(/[-.]/g, '').replace(/^0+/, '')
  return /^\d*$/.test(digits) && digits.length <= 15 ? Number(v) : v
})

// Return DATE and DATE[] as 'YYYY-MM-DD'. The default parser makes a local midnight
// Date, which turns into the previous day in JSON when the server is ahead of UTC.
types.setTypeParser(1082, (v) => v)
const DATE_ARRAY: number = 1182
const TEXT_ARRAY: number = 1009
types.setTypeParser(DATE_ARRAY, types.getTypeParser(TEXT_ARRAY))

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
  if (config.sqlLogging) {
    console.debug(`[db] query(${Date.now() - start}ms): ${text.replace(/\s+/g, ' ').slice(0, 100)}`)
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
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function testConnection(retries = 10): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await queryOne<{ now: string }>('SELECT now()')
      console.log('[db] Connected — server time:', result?.now)
      return
    } catch (err) {
      if (attempt >= retries) throw err
      console.log(`[db] Waiting for database (attempt ${attempt}/${retries})…`)
      await new Promise(r => setTimeout(r, 2000))
    }
  }
}
