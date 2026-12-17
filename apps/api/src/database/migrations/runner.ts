import { readdir, readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { pool, query } from '../pool.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_DIR = path.join(__dirname, 'files')

async function ensureMigrationsTable(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      filename  TEXT NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)
}

async function getApplied(): Promise<Set<string>> {
  const result = await query<{ filename: string }>('SELECT filename FROM _migrations ORDER BY applied_at')
  return new Set(result.rows.map(r => r.filename))
}

export async function runMigrations(): Promise<void> {
  await ensureMigrationsTable()
  const applied = await getApplied()

  let files: string[]
  try {
    files = (await readdir(MIGRATIONS_DIR)).filter(f => f.endsWith('.sql')).sort()
  } catch {
    console.log('[migrations] No migrations directory found, skipping')
    return
  }

  const pending = files.filter(f => !applied.has(f))

  if (pending.length === 0) {
    console.log('[migrations] All up to date')
    return
  }

  for (const file of pending) {
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8')
    console.log(`[migrations] Applying: ${file}`)
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(sql)
      await client.query('INSERT INTO _migrations (filename) VALUES ($1)', [file])
      await client.query('COMMIT')
      console.log(`[migrations] ✓ ${file}`)
    } catch (err) {
      await client.query('ROLLBACK')
      console.error(`[migrations] ✗ ${file} — rolling back`, err)
      throw err
    } finally {
      client.release()
    }
  }

  console.log(`[migrations] Applied ${pending.length} migration(s)`)
}

// Allow `node dist/database/migrations/runner.js` (pnpm migrate)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMigrations()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err)
      process.exit(1)
    })
}
