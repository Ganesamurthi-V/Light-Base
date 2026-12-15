import { config } from '../config.js'
import { hmac } from '../lib/crypto.js'

export function schemaNameFor(projectId: string): string {
  return `proj_${projectId.replace(/-/g, '').toLowerCase()}`
}

export function projectRoles(schema: string) {
  return {
    owner: `${schema}_owner`,
    anon: `${schema}_anon`,
    authenticated: `${schema}_authenticated`,
    authenticator: `${schema}_authenticator`,
  }
}

/** Derived password for the authenticator role (never shown to users). */
export function authenticatorPassword(projectId: string): string {
  return hmac(config.jwtSecret, `authenticator:${projectId}`)
}

/** Map a real Postgres role name back to the friendly API role name */
export function friendlyRoleName(schema: string, dbRole: string): string {
  const r = projectRoles(schema)
  if (dbRole === r.anon) return 'anon'
  if (dbRole === r.authenticated) return 'authenticated'
  if (dbRole === r.owner) return 'service_role'
  return dbRole
}
