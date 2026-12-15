import type { Request, Response, NextFunction } from 'express'
import { ForbiddenError, UnauthorizedError } from '@lightbase/core'
import { config } from '../config.js'
import { platformTokenFrom, verifyPlatformSession, type PlatformUser } from '../platform/session.js'

export type { PlatformUser }

declare global {
  namespace Express {
    interface Request {
      platformUser?: PlatformUser
      platformAuthVia?: 'bearer' | 'cookie'
    }
  }
}

/** Authenticates a dashboard request from the session cookie or a Bearer token */
export async function requirePlatformAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const found = platformTokenFrom(req)
  if (!found) throw new UnauthorizedError()
  req.platformUser = await verifyPlatformSession(found.token)
  req.platformAuthVia = found.via
  next()
}

/** Origins allowed to use the dashboard API (DASHBOARD_URL, comma-separated) */
export const dashboardOrigins: string[] = [
  ...config.dashboardUrl.split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean),
  ...(config.isProd() ? [] : ['http://localhost:3000', 'http://127.0.0.1:3000']),
]

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * CSRF protection for cookie sessions. SameSite already keeps other sites'
 * requests from carrying the cookie; on top of that, any state-changing request
 * must come from a dashboard origin. Requests that authenticate with a Bearer
 * header cannot be forged by a browser and are not restricted.
 */
export function platformCsrf(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method) || req.headers.authorization?.startsWith('Bearer ')) return next()
  const origin = req.headers.origin
  if (origin) {
    if (!dashboardOrigins.includes(origin)) throw new ForbiddenError('Request origin is not allowed')
    return next()
  }
  // No Origin header: allowed only when no session cookie is involved (e.g. curl login)
  if (platformTokenFrom(req)?.via === 'cookie') throw new ForbiddenError('Missing Origin header')
  next()
}
