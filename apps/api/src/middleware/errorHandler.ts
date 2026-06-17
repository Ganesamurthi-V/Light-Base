import type { Request, Response, NextFunction } from 'express'
import { ZodError } from 'zod'
import { AppError, ValidationError } from '@supabase-lite/core'

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  // Zod validation errors
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {}
    for (const issue of err.errors) {
      fields[issue.path.join('.')] = issue.message
    }
    res.status(422).json({
      error: 'Validation failed',
      code: 'VALIDATION_ERROR',
      fields,
    })
    return
  }

  // Our own AppError subclasses
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err instanceof ValidationError && err.fields ? { fields: err.fields } : {}),
    })
    return
  }

  // PostgreSQL unique violation
  if ((err as any)?.code === '23505') {
    res.status(409).json({ error: 'Unique constraint violation', code: 'CONFLICT' })
    return
  }

  // PostgreSQL undefined table
  if ((err as any)?.code === '42P01') {
    res.status(404).json({ error: 'Table not found', code: 'NOT_FOUND' })
    return
  }

  // Unknown error
  console.error('[api] Unhandled error:', err)
  res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_ERROR',
  })
}
