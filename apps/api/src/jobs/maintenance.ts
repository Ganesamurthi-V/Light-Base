import { pool } from '../database/pool.js'
import { config } from '../config.js'

/** Periodic cleanup: old request logs and dead refresh tokens */
export async function runMaintenance(): Promise<void> {
  try {
    const logs = await pool.query(
      `DELETE FROM request_logs WHERE created_at < now() - make_interval(days => $1)`,
      [config.logRetentionDays]
    )
    const tokens = await pool.query(
      `DELETE FROM refresh_tokens WHERE expires_at < now() OR (revoked AND created_at < now() - interval '1 day')`
    )
    if ((logs.rowCount ?? 0) + (tokens.rowCount ?? 0) > 0) {
      console.log(`[maintenance] removed ${logs.rowCount} log rows, ${tokens.rowCount} refresh tokens`)
    }
  } catch (err: any) {
    console.error('[maintenance] failed:', err.message)
  }
}

export function scheduleMaintenance(): NodeJS.Timeout {
  runMaintenance()
  const t = setInterval(runMaintenance, 60 * 60 * 1000)
  t.unref()
  return t
}
