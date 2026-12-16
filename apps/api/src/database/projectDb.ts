import { decryptSecret } from '../lib/secrets.js'
import pg from 'pg'
import { config } from '../config.js'
import { quoteIdent } from '../lib/sql.js'
import { authenticatorPassword, projectRoles } from '../projects/roles.js'
import type { Project, RequestRole } from '@lightbase/core'

const { Pool, Client } = pg

export interface RoleContext {
  role: RequestRole
  claims: Record<string, unknown>
  userId: string | null
}

export const SERVICE_CONTEXT: RoleContext = {
  role: 'service_role',
  claims: { role: 'service_role' },
  userId: null,
}

type ProjectRef = Pick<Project, 'id' | 'db_schema'>

function connectionStringFor(user: string, password: string): string {
  const url = new URL(config.databaseUrl)
  url.username = encodeURIComponent(user)
  url.password = encodeURIComponent(password)
  return url.toString()
}

// ─── Per-project connection pools (authenticator role) ───────────────────────

const pools = new Map<string, pg.Pool>()

function authenticatorPool(project: ProjectRef): pg.Pool {
  let p = pools.get(project.id)
  if (!p) {
    const roles = projectRoles(project.db_schema)
    p = new Pool({
      connectionString: connectionStringFor(roles.authenticator, authenticatorPassword(project.id)),
      max: 5,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 5_000,
      allowExitOnIdle: true,
    })
    p.on('error', (err) => console.error(`[db] project pool error (${project.id}):`, err.message))
    pools.set(project.id, p)
  }
  return p
}

export async function closeProjectPools(projectId: string): Promise<void> {
  const p = pools.get(projectId)
  if (p) {
    pools.delete(projectId)
    await p.end().catch(() => {})
  }
}

export async function closeAllProjectPools(): Promise<void> {
  await Promise.all([...pools.keys()].map(closeProjectPools))
}

export function dbRoleFor(schema: string, role: RequestRole): string {
  const r = projectRoles(schema)
  if (role === 'service_role') return r.owner
  if (role === 'authenticated') return r.authenticated
  return r.anon
}

/**
 * Runs `fn` in a transaction as the Postgres role matching the request role,
 * with JWT claims available to RLS policies through auth.uid() / auth.jwt().
 */
export async function withProjectRole<T>(
  project: ProjectRef,
  ctx: RoleContext,
  fn: (client: pg.PoolClient) => Promise<T>,
  opts: { statementTimeoutMs?: number } = {}
): Promise<T> {
  const client = await authenticatorPool(project).connect()
  try {
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE ${quoteIdent(dbRoleFor(project.db_schema, ctx.role))}`)
    await client.query(
      `SELECT set_config('search_path', $1, true),
              set_config('request.jwt.claims', $2, true),
              set_config('request.jwt.claim.sub', $3, true),
              set_config('request.jwt.claim.role', $4, true),
              set_config('statement_timeout', $5, true)`,
      [
        `${quoteIdent(project.db_schema)}, auth`,
        JSON.stringify(ctx.claims),
        ctx.userId ?? '',
        ctx.role,
        String(opts.statementTimeoutMs ?? 15_000),
      ]
    )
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

/**
 * Opens a dedicated connection as the project owner. Used for the SQL editor and
 * for DDL issued from the dashboard. A fresh connection is used so that any
 * session state a user sets (SET ..., temp tables) never leaks between requests.
 */
export async function withOwnerClient<T>(
  project: ProjectRef & { db_password: string },
  fn: (client: pg.Client) => Promise<T>,
  opts: { statementTimeoutMs?: number } = {}
): Promise<T> {
  const roles = projectRoles(project.db_schema)
  const client = new Client({
    connectionString: connectionStringFor(roles.owner, decryptSecret(project.db_password)),
    statement_timeout: opts.statementTimeoutMs ?? 60_000,
    connectionTimeoutMillis: 5_000,
  })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end().catch(() => {})
  }
}

/** Runs DDL as owner inside a transaction */
export async function ownerTransaction<T>(
  project: ProjectRef & { db_password: string },
  fn: (client: pg.Client) => Promise<T>
): Promise<T> {
  return withOwnerClient(project, async (client) => {
    await client.query('BEGIN')
    try {
      const result = await fn(client)
      await client.query('COMMIT')
      return result
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    }
  })
}
