import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { UnauthorizedError } from '@lightbase/core'
import type { JWTPayload } from '@lightbase/core'

// All tokens share one signing secret and are told apart by `type`.

// ─── Project user access tokens ──────────────────────────────────────────────
export function signAccessToken(
  payload: { sub: string; email: string; role: string; project_id: string; user_metadata?: unknown; app_metadata?: unknown },
  expiresInSeconds: number
): string {
  return jwt.sign({ ...payload, type: 'access' }, config.jwtSecret, { expiresIn: expiresInSeconds })
}

export function decodeToken(token: string): Record<string, any> {
  try {
    return jwt.verify(token, config.jwtSecret) as Record<string, any>
  } catch (err: any) {
    throw new UnauthorizedError(err?.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token')
  }
}

/** Verifies a user access token and checks it belongs to the given project */
export function verifyAccessToken(token: string, projectId: string): JWTPayload {
  const payload = decodeToken(token)
  if (payload.type !== 'access' || payload.project_id !== projectId) {
    throw new UnauthorizedError('Invalid token for this project')
  }
  return payload as JWTPayload
}

// ─── Platform (dashboard) tokens ──────────────────────────────────────────────
export interface PlatformTokenPayload { sub: string; email: string; role: string; sv?: number }

export function signPlatformToken(user: { id: string; email: string; role: string; sv?: number }): string {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, sv: user.sv ?? 0, type: 'platform' },
    config.jwtSecret,
    { expiresIn: config.platformTokenExpiry } as jwt.SignOptions
  )
}

export function verifyPlatformToken(token: string): PlatformTokenPayload {
  const payload = decodeToken(token)
  if (payload.type !== 'platform') throw new UnauthorizedError()
  return payload as PlatformTokenPayload
}

// ─── Storage signed URL tokens ───────────────────────────────────────────────
export function signStorageToken(projectId: string, bucket: string, path: string, expiresInSeconds: number): string {
  return jwt.sign({ type: 'storage', project_id: projectId, bucket, path }, config.jwtSecret, { expiresIn: expiresInSeconds })
}

export function verifyStorageToken(token: string, projectId: string, bucket: string, path: string): void {
  const p = decodeToken(token)
  if (p.type !== 'storage' || p.project_id !== projectId || p.bucket !== bucket || p.path !== path) {
    throw new UnauthorizedError('Invalid signed URL')
  }
}
