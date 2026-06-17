import type { Request, Response, NextFunction } from 'express'
import { verifyPlatformToken } from '../platform/platformAuthRoutes.js'
import { UnauthorizedError } from '@supabase-lite/core'
import type { PlatformUser } from '../platform/platformAuthRoutes.js'

declare global {
  namespace Express {
    interface Request {
      platformUser?: PlatformUser
    }
  }
}

export function requirePlatformAuth(req: Request, _res: Response, next: NextFunction): void {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) throw new UnauthorizedError()

  const payload = verifyPlatformToken(auth.slice(7))
  req.platformUser = {
    id: payload.sub,
    email: payload.email,
    role: payload.role,
    created_at: '',
  }
  next()
}
