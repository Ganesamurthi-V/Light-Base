import bcrypt from 'bcryptjs'
import type pg from 'pg'
import { pool, queryOne, queryRows, withTransaction } from '../database/pool.js'
import { config } from '../config.js'
import { randomToken, sha256 } from '../lib/crypto.js'
import { sendEmail, escapeHtml } from '../lib/email.js'
import { signAccessToken } from './tokens.js'
import {
  BadRequestError, ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, DEFAULT_AUTH_SETTINGS,
} from '@supabase-lite/core'
import type { AuthSession, AuthSettings, Project, PublicUser, UserRecord } from '@supabase-lite/core'

const BCRYPT_ROUNDS = config.isTest() ? 4 : 12
const TOKEN_TTL_MS = 60 * 60 * 1000 // confirmation / recovery links: 1 hour
// Used to keep sign-in timing constant for unknown emails
const DUMMY_HASH = bcrypt.hashSync(randomToken(8), BCRYPT_ROUNDS)

// ─── Settings ─────────────────────────────────────────────────────────────────

export function authSettings(project: Pick<Project, 'auth_settings'>): AuthSettings {
  return { ...DEFAULT_AUTH_SETTINGS, ...(project.auth_settings ?? {}) }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function toPublicUser(u: UserRecord): PublicUser {
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    confirmed_at: u.confirmed_at,
    last_sign_in_at: u.last_sign_in_at,
    banned_until: u.banned_until,
    created_at: u.created_at,
    updated_at: u.updated_at,
    user_metadata: u.raw_user_meta_data ?? {},
    app_metadata: u.raw_app_meta_data ?? {},
  }
}

function assertPassword(project: Project, password: string): void {
  const min = authSettings(project).password_min_length
  if (password.length < min) throw new BadRequestError(`Password must be at least ${min} characters`, 'WEAK_PASSWORD')
  if (password.length > 72) throw new BadRequestError('Password must be at most 72 characters', 'WEAK_PASSWORD')
}

function isBanned(u: UserRecord): boolean {
  return !!u.banned_until && new Date(u.banned_until) > new Date()
}

async function buildSession(client: pg.ClientBase, user: UserRecord, project: Project): Promise<AuthSession> {
  const expiresIn = authSettings(project).jwt_expiry
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    role: user.role,
    project_id: project.id,
    user_metadata: user.raw_user_meta_data,
    app_metadata: user.raw_app_meta_data,
  }, expiresIn)

  const refreshToken = randomToken(40)
  await client.query(
    `INSERT INTO refresh_tokens (user_id, project_id, token, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
    [user.id, project.id, sha256(refreshToken), config.refreshTokenDays]
  )
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    token_type: 'bearer',
    user: toPublicUser(user),
  }
}

function actionLink(project: Project, type: 'signup' | 'recovery', token: string, redirectTo?: string): string {
  const url = new URL(`${config.apiPublicUrl}/v1/projects/${project.id}/auth/verify`)
  url.searchParams.set('type', type)
  url.searchParams.set('token', token)
  url.searchParams.set('redirect_to', redirectTo ?? authSettings(project).site_url)
  return url.toString()
}

async function sendConfirmationEmail(project: Project, email: string, token: string, redirectTo?: string) {
  const link = actionLink(project, 'signup', token, redirectTo)
  await sendEmail({
    to: email,
    subject: `Confirm your signup — ${project.name}`,
    html: `<h2>Confirm your email</h2><p>Follow this link to confirm your account for <b>${escapeHtml(project.name)}</b>:</p>
           <p><a href="${escapeHtml(link)}">Confirm my email</a></p>`,
  })
}

/** Only accept redirect targets on the project's site URL (avoid open redirects) */
export function safeRedirect(project: Project, redirectTo: string | undefined): string {
  const site = authSettings(project).site_url
  if (!redirectTo) return site
  try {
    const target = new URL(redirectTo)
    const allowed = new URL(site)
    if (target.origin === allowed.origin) return target.toString()
  } catch { /* fall through */ }
  return site
}

// ─── Sign up / sign in ───────────────────────────────────────────────────────

export async function signUp(
  project: Project,
  email: string,
  password: string,
  metadata: Record<string, unknown> = {},
  redirectTo?: string
): Promise<{ session: AuthSession | null; user: PublicUser }> {
  const settings = authSettings(project)
  if (settings.disable_signup) throw new ForbiddenError('Signups are disabled for this project')
  assertPassword(project, password)

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS)
  const needsConfirm = settings.email_confirm_required
  const confirmToken = needsConfirm ? randomToken(24) : null

  const result = await withTransaction(async (client) => {
    const existing = await client.query(
      'SELECT id FROM auth_users WHERE project_id = $1 AND email = $2',
      [project.id, email.toLowerCase()]
    )
    if (existing.rows.length > 0) throw new ConflictError('User already registered')

    const inserted = await client.query<UserRecord>(
      `INSERT INTO auth_users
         (project_id, email, password_hash, confirmed_at, raw_user_meta_data, raw_app_meta_data,
          email_confirm_token, email_confirm_sent_at, last_sign_in_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        project.id, email.toLowerCase(), passwordHash,
        needsConfirm ? null : new Date(),
        JSON.stringify(metadata), JSON.stringify({ provider: 'email' }),
        confirmToken ? sha256(confirmToken) : null,
        confirmToken ? new Date() : null,
        needsConfirm ? null : new Date(),
      ]
    )
    const user = inserted.rows[0]
    const session = needsConfirm ? null : await buildSession(client, user, project)
    return { session, user: toPublicUser(user) }
  })

  if (confirmToken) await sendConfirmationEmail(project, email, confirmToken, safeRedirect(project, redirectTo))
  return result
}

export async function signIn(project: Project, email: string, password: string): Promise<AuthSession> {
  const user = await queryOne<UserRecord>(
    'SELECT * FROM auth_users WHERE project_id = $1 AND email = $2',
    [project.id, email.toLowerCase()]
  )

  // Always run bcrypt to keep timing similar for unknown emails
  const hash = user?.password_hash ?? DUMMY_HASH
  const valid = await bcrypt.compare(password, hash)
  if (!user || !user.password_hash || !valid) throw new UnauthorizedError('Invalid email or password')

  if (isBanned(user)) throw new ForbiddenError('User is banned')
  if (!user.confirmed_at && authSettings(project).email_confirm_required) {
    throw new ForbiddenError('Email not confirmed')
  }

  return withTransaction(async (client) => {
    const updated = await client.query<UserRecord>(
      'UPDATE auth_users SET last_sign_in_at = now() WHERE id = $1 RETURNING *',
      [user.id]
    )
    return buildSession(client, updated.rows[0], project)
  })
}

export async function refreshSession(project: Project, refreshToken: string): Promise<AuthSession> {
  let reusedBy: string | null = null
  try {
    return await rotateRefreshToken(project, refreshToken, (userId) => { reusedBy = userId })
  } finally {
    if (reusedBy) {
      // Reuse of a rotated token: assume theft and revoke the whole family.
      // Done outside the (rolled back) transaction so it sticks.
      await pool.query('UPDATE refresh_tokens SET revoked = true WHERE user_id = $1', [reusedBy])
    }
  }
}

async function rotateRefreshToken(project: Project, refreshToken: string, onReuse: (userId: string) => void): Promise<AuthSession> {
  return withTransaction(async (client) => {
    const rt = await client.query<{ id: string; user_id: string; revoked: boolean; expires_at: string }>(
      `SELECT id, user_id, revoked, expires_at FROM refresh_tokens
       WHERE token = $1 AND project_id = $2 FOR UPDATE`,
      [sha256(refreshToken), project.id]
    )
    if (rt.rows.length === 0) throw new UnauthorizedError('Invalid refresh token')
    const { id, user_id, revoked, expires_at } = rt.rows[0]

    if (revoked) {
      onReuse(user_id)
      throw new UnauthorizedError('Refresh token has been revoked')
    }
    if (new Date(expires_at) < new Date()) throw new UnauthorizedError('Refresh token expired')

    await client.query('UPDATE refresh_tokens SET revoked = true WHERE id = $1', [id])

    const user = await client.query<UserRecord>('SELECT * FROM auth_users WHERE id = $1', [user_id])
    if (user.rows.length === 0) throw new UnauthorizedError('User no longer exists')
    if (isBanned(user.rows[0])) throw new ForbiddenError('User is banned')

    return buildSession(client, user.rows[0], project)
  })
}

export async function signOut(project: Project, refreshToken: string, scope: 'local' | 'global' = 'local', userId?: string): Promise<void> {
  if (scope === 'global' && userId) {
    await pool.query('UPDATE refresh_tokens SET revoked = true WHERE user_id = $1 AND project_id = $2', [userId, project.id])
    return
  }
  await pool.query(
    'UPDATE refresh_tokens SET revoked = true WHERE token = $1 AND project_id = $2',
    [sha256(refreshToken), project.id]
  )
}

// ─── Email confirmation & recovery ───────────────────────────────────────────

export async function resendConfirmation(project: Project, email: string, redirectTo?: string): Promise<void> {
  const user = await queryOne<UserRecord>(
    'SELECT * FROM auth_users WHERE project_id = $1 AND email = $2',
    [project.id, email.toLowerCase()]
  )
  if (!user || user.confirmed_at) return // don't reveal whether the email exists
  const token = randomToken(24)
  await pool.query(
    'UPDATE auth_users SET email_confirm_token = $1, email_confirm_sent_at = now() WHERE id = $2',
    [sha256(token), user.id]
  )
  await sendConfirmationEmail(project, user.email, token, safeRedirect(project, redirectTo))
}

export async function requestRecovery(project: Project, email: string, redirectTo?: string): Promise<void> {
  const user = await queryOne<UserRecord>(
    'SELECT * FROM auth_users WHERE project_id = $1 AND email = $2',
    [project.id, email.toLowerCase()]
  )
  if (!user) return // don't reveal whether the email exists
  const token = randomToken(24)
  await pool.query(
    'UPDATE auth_users SET recovery_token = $1, recovery_sent_at = now() WHERE id = $2',
    [sha256(token), user.id]
  )
  const link = actionLink(project, 'recovery', token, safeRedirect(project, redirectTo))
  await sendEmail({
    to: user.email,
    subject: `Reset your password — ${project.name}`,
    html: `<h2>Reset password</h2><p>Follow this link to reset the password for your <b>${escapeHtml(project.name)}</b> account:</p>
           <p><a href="${escapeHtml(link)}">Reset password</a></p><p>If you did not request this, ignore this email.</p>`,
  })
}

/**
 * Verifies a confirmation or recovery token. Both flows sign the user in, so
 * the caller can then update the password with PUT /auth/user.
 */
export async function verifyToken(project: Project, type: 'signup' | 'recovery', token: string): Promise<AuthSession> {
  const column = type === 'signup' ? 'email_confirm_token' : 'recovery_token'
  const sentColumn = type === 'signup' ? 'email_confirm_sent_at' : 'recovery_sent_at'

  return withTransaction(async (client) => {
    const found = await client.query<UserRecord & { sent_at: string }>(
      `SELECT *, ${sentColumn} AS sent_at FROM auth_users WHERE project_id = $1 AND ${column} = $2 FOR UPDATE`,
      [project.id, sha256(token)]
    )
    const user = found.rows[0]
    if (!user || !user.sent_at || Date.now() - new Date(user.sent_at).getTime() > TOKEN_TTL_MS) {
      throw new UnauthorizedError('Token is invalid or has expired')
    }
    if (isBanned(user)) throw new ForbiddenError('User is banned')

    const updated = await client.query<UserRecord>(
      `UPDATE auth_users
       SET ${column} = NULL, confirmed_at = coalesce(confirmed_at, now()), last_sign_in_at = now()
       WHERE id = $1 RETURNING *`,
      [user.id]
    )
    return buildSession(client, updated.rows[0], project)
  })
}

// ─── Current user ─────────────────────────────────────────────────────────────

export async function getUser(userId: string, projectId: string): Promise<PublicUser> {
  const user = await queryOne<UserRecord>(
    'SELECT * FROM auth_users WHERE id = $1 AND project_id = $2',
    [userId, projectId]
  )
  if (!user) throw new NotFoundError('User')
  return toPublicUser(user)
}

export interface UserUpdate {
  email?: string
  password?: string
  data?: Record<string, unknown>
}

export async function updateUser(project: Project, userId: string, updates: UserUpdate & {
  app_metadata?: Record<string, unknown>
  email_confirm?: boolean
  ban_duration?: string
  role?: string
}): Promise<PublicUser> {
  const sets: string[] = []
  const values: unknown[] = []
  const add = (sql: string, v: unknown) => {
    values.push(v)
    sets.push(sql.replace('?', `$${values.length}`))
  }

  if (updates.email) add('email = ?', updates.email.toLowerCase())
  if (updates.password) {
    assertPassword(project, updates.password)
    add('password_hash = ?', await bcrypt.hash(updates.password, BCRYPT_ROUNDS))
  }
  // user_metadata is merged, like Supabase
  if (updates.data) add('raw_user_meta_data = raw_user_meta_data || ?::jsonb', JSON.stringify(updates.data))
  if (updates.app_metadata) add('raw_app_meta_data = raw_app_meta_data || ?::jsonb', JSON.stringify(updates.app_metadata))
  if (updates.email_confirm === true) sets.push('confirmed_at = coalesce(confirmed_at, now())')
  if (updates.email_confirm === false) sets.push('confirmed_at = NULL')
  if (updates.role) add('role = ?', updates.role)
  if (updates.ban_duration !== undefined) {
    if (updates.ban_duration === 'none') sets.push('banned_until = NULL')
    else add('banned_until = now() + ?::interval', updates.ban_duration)
  }

  if (sets.length === 0) throw new BadRequestError('No fields to update')

  values.push(userId, project.id)
  const result = await pool.query<UserRecord>(
    `UPDATE auth_users SET ${sets.join(', ')}
     WHERE id = $${values.length - 1} AND project_id = $${values.length}
     RETURNING *`,
    values
  )
  if (result.rows.length === 0) throw new NotFoundError('User')
  if (updates.ban_duration && updates.ban_duration !== 'none') {
    await pool.query('UPDATE refresh_tokens SET revoked = true WHERE user_id = $1', [userId])
  }
  return toPublicUser(result.rows[0])
}

// ─── Admin ────────────────────────────────────────────────────────────────────

export async function listUsers(
  projectId: string,
  opts: { limit?: number; offset?: number; search?: string } = {}
): Promise<{ users: PublicUser[]; total: number }> {
  const search = opts.search ? `%${opts.search.toLowerCase()}%` : null
  const users = await queryRows<UserRecord>(
    `SELECT * FROM auth_users
     WHERE project_id = $1 AND ($2::text IS NULL OR email LIKE $2)
     ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
    [projectId, search, Math.min(opts.limit ?? 50, 500), opts.offset ?? 0]
  )
  const total = await queryOne<{ count: number }>(
    'SELECT count(*)::int AS count FROM auth_users WHERE project_id = $1 AND ($2::text IS NULL OR email LIKE $2)',
    [projectId, search]
  )
  return { users: users.map(toPublicUser), total: total?.count ?? 0 }
}

export async function adminCreateUser(project: Project, input: {
  email: string
  password?: string
  email_confirm?: boolean
  user_metadata?: Record<string, unknown>
  app_metadata?: Record<string, unknown>
}): Promise<PublicUser> {
  if (input.password) assertPassword(project, input.password)
  const hash = input.password ? await bcrypt.hash(input.password, BCRYPT_ROUNDS) : null
  try {
    const result = await pool.query<UserRecord>(
      `INSERT INTO auth_users (project_id, email, password_hash, confirmed_at, raw_user_meta_data, raw_app_meta_data)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [
        project.id, input.email.toLowerCase(), hash,
        input.email_confirm === false ? null : new Date(),
        JSON.stringify(input.user_metadata ?? {}),
        JSON.stringify({ provider: 'email', ...(input.app_metadata ?? {}) }),
      ]
    )
    return toPublicUser(result.rows[0])
  } catch (err: any) {
    if (err?.code === '23505') throw new ConflictError('A user with this email already exists')
    throw err
  }
}

export async function deleteUser(userId: string, projectId: string): Promise<void> {
  const result = await pool.query(
    'DELETE FROM auth_users WHERE id = $1 AND project_id = $2',
    [userId, projectId]
  )
  if (result.rowCount === 0) throw new NotFoundError('User')
}
