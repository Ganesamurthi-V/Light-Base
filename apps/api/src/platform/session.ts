import type { Request, Response, CookieOptions } from 'express'
import { queryOne } from '../database/pool.js'
import { config } from '../config.js'
import { decodeToken, signPlatformToken } from '../auth/tokens.js'
import { UnauthorizedError } from '@lightbase/core'

/*
 * Dashboard sessions. The browser holds the platform JWT in an HttpOnly cookie
 * (never readable by page scripts); scripts and CLIs may send it as a Bearer
 * token instead. Every token carries the user's session_version, checked on each
 * request, so signing out everywhere or changing the password revokes it.
 */

export interface PlatformUser {
  id: string
  email: string
  role: string
}

interface SessionUserRow extends PlatformUser {
  session_version: number
}

const COOKIE_PATH = '/platform'

function cookieOptions(maxAgeMs?: number): CookieOptions {
  return {
    httpOnly: true,
    secure: config.sessionCookieSecure || config.sessionCookieSameSite === 'none',
    sameSite: config.sessionCookieSameSite,
    path: COOKIE_PATH,
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  }
}

/** Issues a token for the user, sets it as the session cookie, and returns it */
export function startSession(res: Response, user: SessionUserRow): string {
  const token = signPlatformToken({ id: user.id, email: user.email, role: user.role, sv: user.session_version })
  const { exp } = decodeToken(token)
  const maxAge = exp ? exp * 1000 - Date.now() : undefined
  res.cookie(config.sessionCookieName, token, cookieOptions(maxAge))
  return token
}

export function endSession(res: Response): void {
  res.clearCookie(config.sessionCookieName, cookieOptions())
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()) } catch { return undefined }
    }
  }
  return undefined
}

/** The platform token on a request: an Authorization Bearer header wins over the cookie */
export function platformTokenFrom(req: Request): { token: string; via: 'bearer' | 'cookie' } | null {
  const auth = req.headers.authorization
  if (auth?.startsWith('Bearer ')) return { token: auth.slice(7), via: 'bearer' }
  const cookie = readCookie(req, config.sessionCookieName)
  return cookie ? { token: cookie, via: 'cookie' } : null
}

/** Verifies a platform token, including that its session has not been revoked */
export async function verifyPlatformSession(token: string): Promise<PlatformUser> {
  const payload = decodeToken(token)
  if (payload.type !== 'platform' || typeof payload.sub !== 'string') throw new UnauthorizedError()
  const user = await queryOne<SessionUserRow>(
    'SELECT id, email, role, session_version FROM platform_users WHERE id = $1',
    [payload.sub]
  )
  if (!user || (payload.sv ?? 0) !== user.session_version) {
    throw new UnauthorizedError('Session expired, please sign in again')
  }
  return { id: user.id, email: user.email, role: user.role }
}

/** Revokes every session of the user; returns the row needed to start a new one */
export async function revokeAllSessions(userId: string): Promise<SessionUserRow | null> {
  return queryOne<SessionUserRow>(
    `UPDATE platform_users SET session_version = session_version + 1 WHERE id = $1
     RETURNING id, email, role, session_version`,
    [userId]
  )
}
