import { decryptSecret, encryptSecret, isEncrypted, scramVerifier } from '../lib/secrets.js'
import type pg from 'pg'
import { quoteIdent, quoteLiteral } from '../lib/sql.js'
import { pool, queryRows } from '../database/pool.js'
import { closeProjectPools } from '../database/projectDb.js'
import { authenticatorPassword, projectRoles, schemaNameFor } from './roles.js'

export { schemaNameFor, projectRoles } from './roles.js'

/**
 * Every project is isolated in its own Postgres schema with four dedicated roles:
 *
 *   <schema>_owner          LOGIN — owns the schema and its tables. Used by the SQL
 *                           editor, the dashboard and service_role API requests.
 *                           Table owners bypass RLS, which is what service_role means.
 *   <schema>_anon           NOLOGIN — used for requests made with the anon key.
 *   <schema>_authenticated  NOLOGIN — used for requests carrying a user JWT.
 *   <schema>_authenticator  LOGIN NOINHERIT — the connection role for the REST API.
 *                           It can only SET ROLE into this project's roles, so even
 *                           `RESET ROLE` inside user-defined functions cannot escape
 *                           the project sandbox.
 */

type Queryable = Pick<pg.PoolClient, 'query'>

async function ensureRole(db: Queryable, role: string, opts: string, password?: string): Promise<void> {
  const exists = await db.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])
  const pw = password ? ` PASSWORD ${quoteLiteral(scramVerifier(password))}` : ''
  if (exists.rowCount === 0) {
    await db.query(`CREATE ROLE ${quoteIdent(role)} ${opts}${pw}`)
  } else {
    await db.query(`ALTER ROLE ${quoteIdent(role)} ${opts}${pw}`)
  }
}

/**
 * Creates (or repairs) the schema and roles for a project. Idempotent — run on
 * project creation and for every project at startup.
 */
export async function provisionProject(
  db: Queryable,
  project: { id: string; db_schema: string; db_password: string }
): Promise<void> {
  const schema = project.db_schema
  const r = projectRoles(schema)
  const S = quoteIdent(schema)
  const [OWNER, ANON, AUTHED, AUTHN] = [r.owner, r.anon, r.authenticated, r.authenticator].map(quoteIdent)

  await ensureRole(db, r.owner, 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION CONNECTION LIMIT 20', project.db_password)
  await ensureRole(db, r.anon, 'NOLOGIN NOINHERIT')
  await ensureRole(db, r.authenticated, 'NOLOGIN NOINHERIT')
  await ensureRole(db, r.authenticator, 'LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE', authenticatorPassword(project.id))

  // The authenticator can switch into this project's roles only
  await db.query(`GRANT ${ANON}, ${AUTHED}, ${OWNER} TO ${AUTHN}`)
  // The platform connection must be able to manage these roles
  await db.query(`GRANT ${ANON}, ${AUTHED}, ${OWNER}, ${AUTHN} TO CURRENT_USER`).catch(() => {})

  await db.query(`CREATE SCHEMA IF NOT EXISTS ${S} AUTHORIZATION ${OWNER}`)
  await db.query(`ALTER SCHEMA ${S} OWNER TO ${OWNER}`)
  await db.query(`GRANT USAGE ON SCHEMA ${S} TO ${ANON}, ${AUTHED}`)

  // Supabase-style default privileges: anon/authenticated may touch every table
  // that the owner creates; Row Level Security policies decide what is visible.
  await db.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${OWNER} IN SCHEMA ${S} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ANON}, ${AUTHED}`)
  await db.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${OWNER} IN SCHEMA ${S} GRANT USAGE, SELECT ON SEQUENCES TO ${ANON}, ${AUTHED}`)
  await db.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${OWNER} IN SCHEMA ${S} GRANT EXECUTE ON FUNCTIONS TO ${ANON}, ${AUTHED}`)

  await db.query(`ALTER ROLE ${OWNER} SET search_path = ${S}, auth`)
  await db.query(`ALTER ROLE ${AUTHN} SET search_path = ${S}, auth`)
}

/** Drops the schema and roles of a project. */
export async function deprovisionProject(projectId: string, schema: string): Promise<void> {
  await closeProjectPools(projectId)
  const r = projectRoles(schema)
  const roles = [r.authenticator, r.anon, r.authenticated, r.owner]

  // Kick out any open sessions (e.g. direct connections with the owner password)
  await pool.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = ANY($1::text[])`,
    [roles]
  )

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`)
    for (const role of roles) {
      const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])
      if (exists.rowCount === 0) continue
      await client.query(`DROP OWNED BY ${quoteIdent(role)} CASCADE`)
      await client.query(`DROP ROLE ${quoteIdent(role)}`)
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

/**
 * Startup reconciliation: provisions any project that is missing its schema or
 * roles, and migrates legacy projects that were created on the shared `public` schema.
 */
export async function reconcileProjects(): Promise<void> {
  const projects = await queryRows<{ id: string; db_schema: string; db_password: string }>(
    'SELECT id, db_schema, db_password FROM projects'
  )
  for (const row of projects) {
    const p = { ...row, db_password: decryptSecret(row.db_password) }
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      if (p.db_schema === 'public' || !p.db_schema.startsWith('proj_')) {
        p.db_schema = schemaNameFor(p.id)
        await client.query('UPDATE projects SET db_schema = $1 WHERE id = $2', [p.db_schema, p.id])
        console.log(`[projects] Migrated legacy project ${p.id} to schema ${p.db_schema}`)
      }
      await provisionProject(client, p)
      if (!isEncrypted(row.db_password)) {
        // Passwords stored before encryption was introduced
        await client.query('UPDATE projects SET db_password = $1 WHERE id = $2', [encryptSecret(p.db_password), p.id])
        console.log(`[projects] Encrypted stored database password for project ${p.id}`)
      }
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      console.error(`[projects] Failed to provision project ${p.id}:`, err)
    } finally {
      client.release()
    }
  }
  if (projects.length) console.log(`[projects] Reconciled ${projects.length} project(s)`)
}
