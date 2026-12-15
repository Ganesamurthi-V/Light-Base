import type { Request, Response, NextFunction } from 'express'
import { verifyPlatformToken } from '../auth/tokens.js'
import { UnauthorizedError } from '@supabase-lite/core'

export interface PlatformUser {
  id: string
  email: string
  role: string
}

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
  req.platformUser = { id: payload.sub, email: payload.email, role: payload.role }
  next()
}
