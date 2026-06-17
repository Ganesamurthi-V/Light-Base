import type { Request, Response, NextFunction } from 'express'
import { verifyToken } from '../auth/authService.js'
import { UnauthorizedError } from '@supabase-lite/core'
import type { JWTPayload } from '@supabase-lite/core'

declare global {
  namespace Express {
    interface Request {
      jwtPayload?: JWTPayload
    }
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) throw new UnauthorizedError()

  const token = auth.slice(7)
  req.jwtPayload = verifyToken(token)
  next()
}
