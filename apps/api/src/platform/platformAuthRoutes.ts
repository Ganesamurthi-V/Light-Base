import { Router } from 'express'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { v4 as uuidv4 } from 'uuid'
import { pool, queryOne } from '../database/pool.js'
import { config } from '../config.js'
import { UnauthorizedError, ConflictError } from '@supabase-lite/core'

export interface PlatformUser {
  id: string
  email: string
  role: string
  created_at: string
}

const BCRYPT_ROUNDS = 12

export function signPlatformToken(user: PlatformUser): string {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, type: 'platform' },
    config.jwtSecret,
    { expiresIn: '24h' } as jwt.SignOptions
  )
}

export function verifyPlatformToken(token: string): { sub: string; email: string; role: string } {
  const payload = jwt.verify(token, config.jwtSecret) as any
  if (payload.type !== 'platform') throw new UnauthorizedError()
  return payload
}

export const platformAuthRouter = Router()

// ─── Register (first user becomes admin) ─────────────────────────────────────
platformAuthRouter.post('/register', async (req, res) => {
  const body = z.object({
    email: z.string().email(),
    password: z.string().min(8),
  }).parse(req.body)

  const existing = await queryOne('SELECT id FROM platform_users WHERE email = $1', [body.email])
  if (existing) throw new ConflictError('Email already registered')

  const countResult = await pool.query('SELECT count(*) FROM platform_users')
  const isFirst = parseInt(countResult.rows[0].count, 10) === 0

  const hash = await bcrypt.hash(body.password, BCRYPT_ROUNDS)
  const result = await pool.query<PlatformUser>(
    `INSERT INTO platform_users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id, email, role, created_at`,
    [body.email.toLowerCase(), hash, isFirst ? 'admin' : 'user']
  )

  const user = result.rows[0]
  const token = signPlatformToken(user)
  res.status(201).json({ token, user })
})

// ─── Login ────────────────────────────────────────────────────────────────────
platformAuthRouter.post('/login', async (req, res) => {
  const body = z.object({
    email: z.string().email(),
    password: z.string(),
  }).parse(req.body)

  const row = await queryOne<PlatformUser & { password_hash: string }>(
    'SELECT id, email, role, created_at, password_hash FROM platform_users WHERE email = $1',
    [body.email.toLowerCase()]
  )
  if (!row) throw new UnauthorizedError('Invalid email or password')

  const valid = await bcrypt.compare(body.password, row.password_hash)
  if (!valid) throw new UnauthorizedError('Invalid email or password')

  const { password_hash, ...user } = row
  const token = signPlatformToken(user)
  res.json({ token, user })
})

// ─── Me ───────────────────────────────────────────────────────────────────────
platformAuthRouter.get('/me', async (req, res) => {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) throw new UnauthorizedError()
  const payload = verifyPlatformToken(auth.slice(7))
  const user = await queryOne<PlatformUser>(
    'SELECT id, email, role, created_at FROM platform_users WHERE id = $1',
    [payload.sub]
  )
  if (!user) throw new UnauthorizedError()
  res.json(user)
})
