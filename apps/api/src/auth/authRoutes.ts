import { Router } from 'express'
import { z } from 'zod'
import * as authService from './authService.js'
import { BadRequestError } from '@supabase-lite/core'
import { resolveProject } from '../middleware/resolveProject.js'
import { apiContext, requireRole, requireUser } from '../middleware/apiContext.js'
import { rateLimit } from '../middleware/rateLimit.js'

export const authRouter = Router({ mergeParams: true })

// All auth routes are scoped under /v1/projects/:projectId/auth
authRouter.use(resolveProject)

const strictLimit = rateLimit({ windowMs: 60_000, max: 30, key: req => `auth:${req.params.projectId}` })
const emailLimit = rateLimit({ windowMs: 60 * 60_000, max: 10, key: req => `mail:${req.params.projectId}` })

const email = z.string().trim().email().max(320)

// ─── Email verification link target (GET from the user's mail client) ──────
// Does not require an API key: the link itself carries a one-time token.
authRouter.get('/verify', strictLimit, async (req, res) => {
  const q = z.object({
    type: z.enum(['signup', 'recovery']),
    token: z.string().min(1),
    redirect_to: z.string().optional(),
  }).parse(req.query)

  const target = new URL(authService.safeRedirect(req.project!, q.redirect_to))
  try {
    const session = await authService.verifyToken(req.project!, q.type, q.token)
    // Tokens go in the URL fragment so they are never sent to servers or logs
    const frag = new URLSearchParams({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: String(session.expires_in),
      expires_at: String(session.expires_at),
      token_type: 'bearer',
      type: q.type,
    })
    target.hash = frag.toString()
  } catch (err: any) {
    target.hash = new URLSearchParams({ error: 'invalid_token', error_description: err?.message ?? 'Invalid token' }).toString()
  }
  res.redirect(303, target.toString())
})

// Everything below requires an API key (anon key is enough)
authRouter.use(apiContext)

// ─── Public settings ─────────────────────────────────────────────────────────
authRouter.get('/settings', (req, res) => {
  const s = authService.authSettings(req.project!)
  res.json({
    disable_signup: s.disable_signup,
    email_confirm_required: s.email_confirm_required,
    password_min_length: s.password_min_length,
    external: { email: true },
  })
})

// ─── Sign Up ──────────────────────────────────────────────────────────────────
authRouter.post('/signup', strictLimit, async (req, res) => {
  const body = z.object({
    email,
    password: z.string().min(1).max(72),
    data: z.record(z.unknown()).optional(),
    redirect_to: z.string().optional(),
  }).parse(req.body)

  const result = await authService.signUp(req.project!, body.email, body.password, body.data, body.redirect_to)
  // With confirmations disabled this is a full session (backwards compatible);
  // otherwise only the (unconfirmed) user is returned.
  if (result.session) return res.status(201).json(result.session)
  res.status(201).json({ user: result.user, session: null, confirmation_sent: true })
})

// ─── Sign In / Refresh ────────────────────────────────────────────────────────
authRouter.post('/token', strictLimit, async (req, res) => {
  const grantType = (req.query.grant_type as string | undefined) ?? req.body?.grant_type
  const body = z.object({
    email: email.optional(),
    password: z.string().optional(),
    refresh_token: z.string().optional(),
  }).parse(req.body ?? {})

  if (grantType === 'password') {
    if (!body.email || !body.password) throw new BadRequestError('email and password required')
    return res.json(await authService.signIn(req.project!, body.email, body.password))
  }
  if (grantType === 'refresh_token') {
    if (!body.refresh_token) throw new BadRequestError('refresh_token required')
    return res.json(await authService.refreshSession(req.project!, body.refresh_token))
  }
  throw new BadRequestError('grant_type must be "password" or "refresh_token"')
})

// ─── Sign Out ─────────────────────────────────────────────────────────────────
authRouter.post('/logout', async (req, res) => {
  const body = z.object({
    refresh_token: z.string().optional(),
    scope: z.enum(['local', 'global']).optional(),
  }).parse(req.body ?? {})
  if (body.scope === 'global') {
    if (!req.ctx?.userId) throw new BadRequestError('Global sign-out requires an access token')
    await authService.signOut(req.project!, '', 'global', req.ctx.userId)
  } else {
    if (!body.refresh_token) throw new BadRequestError('refresh_token required')
    await authService.signOut(req.project!, body.refresh_token)
  }
  res.json({ message: 'Logged out' })
})

// ─── Confirmation / recovery emails ──────────────────────────────────────────
authRouter.post('/resend', emailLimit, async (req, res) => {
  const body = z.object({ email, redirect_to: z.string().optional() }).parse(req.body)
  await authService.resendConfirmation(req.project!, body.email, body.redirect_to)
  res.json({ message: 'If the account exists and is unconfirmed, a confirmation email has been sent' })
})

authRouter.post('/recover', emailLimit, async (req, res) => {
  const body = z.object({ email, redirect_to: z.string().optional() }).parse(req.body)
  await authService.requestRecovery(req.project!, body.email, body.redirect_to)
  res.json({ message: 'If the account exists, a password recovery email has been sent' })
})

// Programmatic verification (e.g. token copied from an email)
authRouter.post('/verify', strictLimit, async (req, res) => {
  const body = z.object({
    type: z.enum(['signup', 'recovery']),
    token: z.string().min(1),
  }).parse(req.body)
  res.json(await authService.verifyToken(req.project!, body.type, body.token))
})

// ─── Current user ─────────────────────────────────────────────────────────────
authRouter.get('/user', requireUser, async (req, res) => {
  res.json(await authService.getUser(req.ctx!.userId!, req.project!.id))
})

authRouter.put('/user', requireUser, async (req, res) => {
  const body = z.object({
    email: email.optional(),
    password: z.string().min(1).max(72).optional(),
    data: z.record(z.unknown()).optional(),
  }).parse(req.body)
  res.json(await authService.updateUser(req.project!, req.ctx!.userId!, body))
})

// ─── Admin (service_role) ─────────────────────────────────────────────────────
const admin = Router({ mergeParams: true })
admin.use(requireRole('service_role'))

admin.get('/users', async (req, res) => {
  const q = z.object({
    limit: z.coerce.number().int().min(1).max(500).optional(),
    offset: z.coerce.number().int().min(0).optional(),
    search: z.string().optional(),
  }).parse(req.query)
  res.json(await authService.listUsers(req.project!.id, q))
})

admin.get('/users/:userId', async (req, res) => {
  res.json(await authService.getUser(req.params.userId, req.project!.id))
})

admin.post('/users', async (req, res) => {
  const body = z.object({
    email,
    password: z.string().min(1).max(72).optional(),
    email_confirm: z.boolean().optional(),
    user_metadata: z.record(z.unknown()).optional(),
    app_metadata: z.record(z.unknown()).optional(),
  }).parse(req.body)
  res.status(201).json(await authService.adminCreateUser(req.project!, body))
})

admin.put('/users/:userId', async (req, res) => {
  const body = z.object({
    email: email.optional(),
    password: z.string().min(1).max(72).optional(),
    user_metadata: z.record(z.unknown()).optional(),
    app_metadata: z.record(z.unknown()).optional(),
    email_confirm: z.boolean().optional(),
    role: z.string().min(1).max(64).optional(),
    ban_duration: z.string().regex(/^(none|\d+\s*(minutes?|hours?|days?|weeks?|years?|h|m|d))$/i,
      'ban_duration must be "none" or like "24 hours" / "7 days"').optional(),
  }).parse(req.body)
  const { user_metadata, ...rest } = body
  res.json(await authService.updateUser(req.project!, req.params.userId, { ...rest, data: user_metadata }))
})

admin.delete('/users/:userId', async (req, res) => {
  await authService.deleteUser(req.params.userId, req.project!.id)
  res.json({ message: 'User deleted' })
})

authRouter.use('/admin', admin)
