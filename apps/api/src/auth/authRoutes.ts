import { Router } from 'express'
import { z } from 'zod'
import * as authService from './authService.js'
import { BadRequestError } from '@supabase-lite/core'
import { requireAuth } from '../middleware/requireAuth.js'
import { resolveProject } from '../middleware/resolveProject.js'

export const authRouter = Router({ mergeParams: true })

// All auth routes are scoped under /projects/:projectId/auth

authRouter.use(resolveProject)

// ─── Sign Up ──────────────────────────────────────────────────────────────────
authRouter.post('/signup', async (req, res) => {
  const body = z.object({
    email: z.string().email(),
    password: z.string().min(6),
    data: z.record(z.unknown()).optional(),
  }).parse(req.body)

  const session = await authService.signUp(
    req.params.projectId,
    body.email,
    body.password,
    body.data
  )
  res.status(201).json(session)
})

// ─── Sign In ──────────────────────────────────────────────────────────────────
authRouter.post('/token', async (req, res) => {
  const body = z.object({
    grant_type: z.enum(['password', 'refresh_token']),
    email: z.string().email().optional(),
    password: z.string().optional(),
    refresh_token: z.string().optional(),
  }).parse(req.body)

  if (body.grant_type === 'password') {
    if (!body.email || !body.password) throw new BadRequestError('email and password required')
    const session = await authService.signIn(req.params.projectId, body.email, body.password)
    return res.json(session)
  }

  if (body.grant_type === 'refresh_token') {
    if (!body.refresh_token) throw new BadRequestError('refresh_token required')
    const session = await authService.refreshSession(req.params.projectId, body.refresh_token)
    return res.json(session)
  }
})

// ─── Sign Out ─────────────────────────────────────────────────────────────────
authRouter.post('/logout', async (req, res) => {
  const { refresh_token } = z.object({ refresh_token: z.string() }).parse(req.body)
  await authService.signOut(refresh_token)
  res.json({ message: 'Logged out' })
})

// ─── Get current user ─────────────────────────────────────────────────────────
authRouter.get('/user', requireAuth, async (req, res) => {
  const user = await authService.getUser(req.jwtPayload!.sub, req.params.projectId)
  res.json(user)
})

// ─── Update current user ──────────────────────────────────────────────────────
authRouter.put('/user', requireAuth, async (req, res) => {
  const body = z.object({
    email: z.string().email().optional(),
    password: z.string().min(6).optional(),
    data: z.record(z.unknown()).optional(),
  }).parse(req.body)

  const user = await authService.updateUser(req.jwtPayload!.sub, req.params.projectId, body)
  res.json(user)
})
