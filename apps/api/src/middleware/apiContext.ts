import { verifyPlatformSession } from '../platform/session.js'
import type { Request, Response, NextFunction } from 'express'
import { ForbiddenError, UnauthorizedError } from '@lightbase/core'
import type { Project, RequestRole } from '@lightbase/core'
import { decodeToken } from '../auth/tokens.js'
import { queryOne, pool } from '../database/pool.js'
import { safeEqual, sha256 } from '../lib/crypto.js'
import type { RoleContext } from '../database/projectDb.js'

export interface RequestContext extends RoleContext {
  /** How the caller authenticated */
  via: 'anon_key' | 'service_key' | 'api_key' | 'user_jwt' | 'platform'
}

declare global {
  namespace Express {
    interface Request {
      ctx?: RequestContext
    }
  }
}

const lastUsedWrites = new Map<string, number>()

async function roleForKey(project: Project, key: string): Promise<{ role: RequestRole; via: RequestContext['via'] } | null> {
  if (safeEqual(key, project.anon_key)) return { role: 'anon', via: 'anon_key' }
  if (safeEqual(key, project.service_role_key)) return { role: 'service_role', via: 'service_key' }
  if (key.startsWith('lb_')) {
    const row = await queryOne<{ id: string; role: RequestRole }>(
      'SELECT id, role FROM api_keys WHERE project_id = $1 AND key_hash = $2',
      [project.id, sha256(key)]
    )
    if (row) {
      const last = lastUsedWrites.get(row.id) ?? 0
      if (Date.now() - last > 60_000) {
        lastUsedWrites.set(row.id, Date.now())
        pool.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [row.id]).catch(() => {})
      }
      return { role: row.role === 'service_role' ? 'service_role' : 'anon', via: 'api_key' }
    }
  }
  return null
}

function looksLikeJwt(token: string): boolean {
  return token.split('.').length === 3
}

/**
 * Resolves who is calling a project API.
 *
 *  - `apikey` (header or ?apikey=) — the anon key, the service role key, or a custom API key
 *  - `Authorization: Bearer <token>` — a project user JWT, a platform (dashboard)
 *    token of the project owner, or one of the keys above
 *
 * When both are given the bearer token decides the role (like Supabase), but an
 * apikey that is present must still be valid.
 */
export async function resolveRequestContext(
  project: Project,
  apikey: string | undefined,
  bearer: string | undefined
): Promise<RequestContext> {
  let keyCtx: RequestContext | null = null
  if (apikey) {
    const r = await roleForKey(project, apikey)
    if (!r) throw new UnauthorizedError('Invalid API key')
    keyCtx = { role: r.role, via: r.via, claims: { role: r.role }, userId: null }
  }

  if (bearer && !(keyCtx && bearer === apikey)) {
    if (looksLikeJwt(bearer)) {
      const payload = decodeToken(bearer)
      if (payload.type === 'platform') {
        await verifyPlatformSession(bearer)
        if (payload.sub !== project.owner_id) throw new ForbiddenError('You do not own this project')
        return { role: 'service_role', via: 'platform', claims: { role: 'service_role' }, userId: null }
      }
      if (payload.type === 'access' && payload.project_id === project.id) {
        const { iat: _iat, exp: _exp, type: _type, ...claims } = payload
        return { role: 'authenticated', via: 'user_jwt', claims: { ...claims, role: 'authenticated' }, userId: payload.sub }
      }
      throw new UnauthorizedError('Invalid token for this project')
    }
    const r = await roleForKey(project, bearer)
    if (!r) throw new UnauthorizedError('Invalid API key')
    return { role: r.role, via: r.via, claims: { role: r.role }, userId: null }
  }

  if (keyCtx) return keyCtx
  throw new UnauthorizedError('No API key found in request. Pass the `apikey` header or an Authorization bearer token.')
}

function readCredentials(req: Request): { apikey?: string; bearer?: string } {
  const header = req.headers.apikey
  const apikey = (Array.isArray(header) ? header[0] : header) || (typeof req.query.apikey === 'string' ? req.query.apikey : undefined)
  const auth = req.headers.authorization
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined
  return { apikey: apikey || undefined, bearer: bearer || undefined }
}

/** Requires valid project credentials; sets req.ctx. Must run after resolveProject. */
export async function apiContext(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const { apikey, bearer } = readCredentials(req)
  req.ctx = await resolveRequestContext(req.project!, apikey, bearer)
  next()
}

/** Like apiContext but never fails — anonymous callers get no ctx */
export async function optionalApiContext(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const { apikey, bearer } = readCredentials(req)
  if (apikey || bearer) req.ctx = await resolveRequestContext(req.project!, apikey, bearer)
  next()
}

export function requireRole(...roles: RequestRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.ctx) throw new UnauthorizedError()
    if (!roles.includes(req.ctx.role)) {
      throw new ForbiddenError(`This endpoint requires one of: ${roles.join(', ')}`)
    }
    next()
  }
}

/** Requires a signed-in project user (a user JWT) */
export function requireUser(req: Request, _res: Response, next: NextFunction): void {
  if (!req.ctx?.userId) throw new UnauthorizedError('A signed-in user is required (Authorization: Bearer <access_token>)')
  next()
}
