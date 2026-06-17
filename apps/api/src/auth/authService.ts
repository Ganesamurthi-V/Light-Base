import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { randomBytes } from 'crypto'
import { v4 as uuidv4 } from 'uuid'
import type { PoolClient } from 'pg'
import { pool, queryOne, queryRows } from '../database/pool.js'
import { config } from '../config.js'
import {
  BadRequestError, ConflictError, NotFoundError, UnauthorizedError
} from '@supabase-lite/core'
import type { AuthSession, JWTPayload, PublicUser, UserRecord } from '@supabase-lite/core'

const BCRYPT_ROUNDS = 12

// ─── Helpers ──────────────────────────────────────────────────────────────────

function toPublicUser(u: UserRecord): PublicUser {
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    confirmed_at: u.confirmed_at,
    created_at: u.created_at,
    updated_at: u.updated_at,
    user_metadata: u.raw_user_meta_data,
  }
}

function signAccessToken(payload: Omit<JWTPayload, 'iat' | 'exp'>): string {
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: config.jwtAccessExpiry,
  } as jwt.SignOptions)
}

async function createRefreshToken(
  client: PoolClient,
  userId: string,
  projectId: string
): Promise<string> {
  const result = await client.query<{ token: string }>(
    `INSERT INTO refresh_tokens (user_id, project_id)
     VALUES ($1, $2)
     RETURNING token`,
    [userId, projectId]
  )
  return result.rows[0].token
}

async function buildSession(
  client: PoolClient,
  user: UserRecord,
  projectId: string
): Promise<AuthSession> {
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    role: user.role,
    project_id: projectId,
  })
  const refreshToken = await createRefreshToken(client, user.id, projectId)
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: 3600,
    token_type: 'bearer',
    user: toPublicUser(user),
  }
}

// ─── Auth Service ─────────────────────────────────────────────────────────────

export async function signUp(
  projectId: string,
  email: string,
  password: string,
  metadata: Record<string, unknown> = {}
): Promise<AuthSession> {
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // Check duplicate
    const existing = await client.query(
      'SELECT id FROM auth_users WHERE project_id = $1 AND email = $2',
      [projectId, email.toLowerCase()]
    )
    if (existing.rows.length > 0) {
      throw new ConflictError('User already registered')
    }

    const result = await client.query<UserRecord>(
      `INSERT INTO auth_users
         (project_id, email, password_hash, confirmed_at, raw_user_meta_data)
       VALUES ($1, $2, $3, now(), $4)
       RETURNING *`,
      [projectId, email.toLowerCase(), passwordHash, JSON.stringify(metadata)]
    )
    const user = result.rows[0]
    const session = await buildSession(client, user, projectId)
    await client.query('COMMIT')
    return session
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export async function signIn(
  projectId: string,
  email: string,
  password: string
): Promise<AuthSession> {
  const user = await queryOne<UserRecord>(
    'SELECT * FROM auth_users WHERE project_id = $1 AND email = $2',
    [projectId, email.toLowerCase()]
  )

  if (!user) throw new UnauthorizedError('Invalid email or password')
  if (!user.password_hash) throw new UnauthorizedError('No password set for this account')

  const valid = await bcrypt.compare(password, user.password_hash)
  if (!valid) throw new UnauthorizedError('Invalid email or password')

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const session = await buildSession(client, user, projectId)
    await client.query('COMMIT')
    return session
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export async function refreshSession(
  projectId: string,
  refreshToken: string
): Promise<AuthSession> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const rt = await client.query<{ user_id: string; revoked: boolean; expires_at: string }>(
      `SELECT user_id, revoked, expires_at
       FROM refresh_tokens
       WHERE token = $1 AND project_id = $2`,
      [refreshToken, projectId]
    )

    if (rt.rows.length === 0) throw new UnauthorizedError('Invalid refresh token')
    const { user_id, revoked, expires_at } = rt.rows[0]

    if (revoked) throw new UnauthorizedError('Refresh token has been revoked')
    if (new Date(expires_at) < new Date()) throw new UnauthorizedError('Refresh token expired')

    // Rotate: revoke old, issue new
    await client.query(
      'UPDATE refresh_tokens SET revoked = true WHERE token = $1',
      [refreshToken]
    )

    const user = await client.query<UserRecord>(
      'SELECT * FROM auth_users WHERE id = $1',
      [user_id]
    )
    if (user.rows.length === 0) throw new NotFoundError('User')

    const session = await buildSession(client, user.rows[0], projectId)
    await client.query('COMMIT')
    return session
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export async function signOut(refreshToken: string): Promise<void> {
  await pool.query(
    'UPDATE refresh_tokens SET revoked = true WHERE token = $1',
    [refreshToken]
  )
}

export async function getUser(userId: string, projectId: string): Promise<PublicUser> {
  const user = await queryOne<UserRecord>(
    'SELECT * FROM auth_users WHERE id = $1 AND project_id = $2',
    [userId, projectId]
  )
  if (!user) throw new NotFoundError('User')
  return toPublicUser(user)
}

export async function updateUser(
  userId: string,
  projectId: string,
  updates: { email?: string; password?: string; data?: Record<string, unknown> }
): Promise<PublicUser> {
  const sets: string[] = []
  const values: unknown[] = []
  let idx = 1

  if (updates.email) {
    sets.push(`email = $${idx++}`)
    values.push(updates.email.toLowerCase())
  }
  if (updates.password) {
    const hash = await bcrypt.hash(updates.password, BCRYPT_ROUNDS)
    sets.push(`password_hash = $${idx++}`)
    values.push(hash)
  }
  if (updates.data) {
    sets.push(`raw_user_meta_data = $${idx++}`)
    values.push(JSON.stringify(updates.data))
  }

  if (sets.length === 0) throw new BadRequestError('No fields to update')

  values.push(userId, projectId)
  const result = await pool.query<UserRecord>(
    `UPDATE auth_users SET ${sets.join(', ')}
     WHERE id = $${idx++} AND project_id = $${idx}
     RETURNING *`,
    values
  )
  if (result.rows.length === 0) throw new NotFoundError('User')
  return toPublicUser(result.rows[0])
}

export async function listUsers(projectId: string): Promise<PublicUser[]> {
  const users = await queryRows<UserRecord>(
    'SELECT * FROM auth_users WHERE project_id = $1 ORDER BY created_at DESC',
    [projectId]
  )
  return users.map(toPublicUser)
}

export async function deleteUser(userId: string, projectId: string): Promise<void> {
  const result = await pool.query(
    'DELETE FROM auth_users WHERE id = $1 AND project_id = $2',
    [userId, projectId]
  )
  if (result.rowCount === 0) throw new NotFoundError('User')
}

export function verifyToken(token: string): JWTPayload {
  try {
    return jwt.verify(token, config.jwtSecret) as JWTPayload
  } catch {
    throw new UnauthorizedError('Invalid or expired token')
  }
}
