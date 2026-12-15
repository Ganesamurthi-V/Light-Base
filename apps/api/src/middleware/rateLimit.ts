import type { Request, Response, NextFunction } from 'express'
import { TooManyRequestsError } from '@supabase-lite/core'

/**
 * Simple fixed-window, in-memory rate limiter. Good enough for a single API
 * instance; put a shared limiter (e.g. nginx limit_req) in front when scaling out.
 */
export function rateLimit(opts: { windowMs: number; max: number; key?: (req: Request) => string }) {
  const hits = new Map<string, { count: number; resetAt: number }>()

  setInterval(() => {
    const now = Date.now()
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k)
  }, opts.windowMs).unref()

  return (req: Request, res: Response, next: NextFunction) => {
    const key = (opts.key?.(req) ?? '') + '|' + (req.ip ?? 'unknown')
    const now = Date.now()
    let entry = hits.get(key)
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + opts.windowMs }
      hits.set(key, entry)
    }
    entry.count++
    res.setHeader('X-RateLimit-Limit', String(opts.max))
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, opts.max - entry.count)))
    if (entry.count > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)))
      throw new TooManyRequestsError()
    }
    next()
  }
}
