import { Router } from 'express'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { pool, queryOne } from '../database/pool.js'
import { config } from '../config.js'
import { signPlatformToken } from '../auth/tokens.js'
import { requirePlatformAuth } from '../middleware/requirePlatformAuth.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { ConflictError, ForbiddenError, UnauthorizedError } from '@supabase-lite/core'

export interface PlatformUserRow {
  id: string
  email: string
  role: string
  created_at: string
}

const BCRYPT_ROUNDS = config.isTest() ? 4 : 12

export const platformAuthRouter = Router()

const limiter = rateLimit({ windowMs: 60_000, max: 20, key: () => 'platform-auth' })

async function userCount(): Promise<number> {
  const r = await pool.query<{ count: string }>('SELECT count(*) FROM platform_users')
  return parseInt(r.rows[0].count, 10)
}

/** Seeds the first admin from PLATFORM_ADMIN_EMAIL / PLATFORM_ADMIN_PASSWORD if no users exist. */
export async function seedPlatformAdmin(): Promise<void> {
  if (!config.platformAdminEmail || !config.platformAdminPassword) return
  if ((await userCount()) > 0) return
  const hash = await bcrypt.hash(config.platformAdminPassword, BCRYPT_ROUNDS)
  await pool.query(
    `INSERT INTO platform_users (email, password_hash, role) VALUES ($1, $2, 'admin') ON CONFLICT (email) DO NOTHING`,
    [config.platformAdminEmail.toLowerCase(), hash]
  )
  console.log(`[platform] Created admin account ${config.platformAdminEmail}`)
}

// ─── Signup status (lets the login page hide "Register") ─────────────────────
platformAuthRouter.get('/status', async (_req, res) => {
  const count = await userCount()
  res.json({ signup_enabled: config.platformAllowSignup || count === 0, has_users: count > 0 })
})

// ─── Register (first user becomes admin) ─────────────────────────────────────
platformAuthRouter.post('/register', limiter, async (req, res) => {
  const body = z.object({
    email: z.string().trim().email(),
    password: z.string().min(8).max(72),
  }).parse(req.body)

  const isFirst = (await userCount()) === 0
  if (!isFirst && !config.platformAllowSignup) throw new ForbiddenError('Registration is disabled on this server')

  const existing = await queryOne('SELECT id FROM platform_users WHERE email = $1', [body.email.toLowerCase()])
  if (existing) throw new ConflictError('Email already registered')

  const hash = await bcrypt.hash(body.password, BCRYPT_ROUNDS)
  const result = await pool.query<PlatformUserRow>(
    `INSERT INTO platform_users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id, email, role, created_at`,
    [body.email.toLowerCase(), hash, isFirst ? 'admin' : 'user']
  )

  const user = result.rows[0]
  res.status(201).json({ token: signPlatformToken(user), user })
})

// ─── Login ────────────────────────────────────────────────────────────────────
platformAuthRouter.post('/login', limiter, async (req, res) => {
  const body = z.object({
    email: z.string().trim().email(),
    password: z.string().min(1),
  }).parse(req.body)

  const row = await queryOne<PlatformUserRow & { password_hash: string }>(
    'SELECT id, email, role, created_at, password_hash FROM platform_users WHERE email = $1',
    [body.email.toLowerCase()]
  )
  if (!row) throw new UnauthorizedError('Invalid email or password')

  const valid = await bcrypt.compare(body.password, row.password_hash)
  if (!valid) throw new UnauthorizedError('Invalid email or password')

  const { password_hash: _ph, ...user } = row
  res.json({ token: signPlatformToken(user), user })
})

// ─── Me ───────────────────────────────────────────────────────────────────────
platformAuthRouter.get('/me', requirePlatformAuth, async (req, res) => {
  const user = await queryOne<PlatformUserRow>(
    'SELECT id, email, role, created_at FROM platform_users WHERE id = $1',
    [req.platformUser!.id]
  )
  if (!user) throw new UnauthorizedError()
  res.json(user)
})

// ─── Change password ──────────────────────────────────────────────────────────
platformAuthRouter.post('/password', requirePlatformAuth, limiter, async (req, res) => {
  const body = z.object({
    current_password: z.string().min(1),
    new_password: z.string().min(8).max(72),
  }).parse(req.body)

  const row = await queryOne<{ password_hash: string }>(
    'SELECT password_hash FROM platform_users WHERE id = $1',
    [req.platformUser!.id]
  )
  if (!row || !(await bcrypt.compare(body.current_password, row.password_hash))) {
    throw new UnauthorizedError('Current password is incorrect')
  }
  await pool.query('UPDATE platform_users SET password_hash = $1 WHERE id = $2', [
    await bcrypt.hash(body.new_password, BCRYPT_ROUNDS), req.platformUser!.id,
  ])
  res.json({ message: 'Password updated' })
})
