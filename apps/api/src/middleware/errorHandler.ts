import type { Request, Response, NextFunction } from 'express'
import { ZodError } from 'zod'
import multer from 'multer'
import { AppError, ValidationError } from '@supabase-lite/core'

// PostgreSQL SQLSTATE → HTTP status
const PG_STATUS: Record<string, number> = {
  '23505': 409, // unique_violation
  '23503': 409, // foreign_key_violation
  '23502': 400, // not_null_violation
  '23514': 400, // check_violation
  '22P02': 400, // invalid_text_representation
  '22001': 400, // string_data_right_truncation
  '22003': 400, // numeric_value_out_of_range
  '22007': 400, // invalid_datetime_format
  '22008': 400, // datetime_field_overflow
  '42703': 400, // undefined_column
  '42883': 404, // undefined_function
  '42P01': 404, // undefined_table
  '42501': 403, // insufficient_privilege (incl. RLS violations)
  '42601': 400, // syntax_error
  '42804': 400, // datatype_mismatch
  '57014': 504, // query_canceled (statement timeout)
  'P0001': 400, // raise_exception
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) return

  if (err instanceof ZodError) {
    const fields: Record<string, string> = {}
    for (const issue of err.errors) fields[issue.path.join('.') || '_'] = issue.message
    const first = err.errors[0]
    res.status(422).json({
      error: first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'Validation failed',
      code: 'VALIDATION_ERROR',
      fields,
    })
    return
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err instanceof ValidationError && err.fields ? { fields: err.fields } : {}),
    })
    return
  }

  if (err instanceof multer.MulterError) {
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message, code: err.code })
    return
  }

  const e = err as any
  // body-parser errors
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON body', code: 'BAD_REQUEST' })
    return
  }
  if (e?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request body too large', code: 'PAYLOAD_TOO_LARGE' })
    return
  }

  // PostgreSQL errors: surface the database message, like PostgREST does
  if (typeof e?.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code) && e.severity) {
    const status = PG_STATUS[e.code] ?? (e.code.startsWith('22') || e.code.startsWith('42') ? 400 : 500)
    if (status < 500) {
      res.status(status).json({ error: e.message, code: e.code, details: e.detail ?? null, hint: e.hint ?? null })
      return
    }
    if (status === 504) {
      res.status(504).json({ error: 'Query timed out', code: e.code })
      return
    }
  }

  console.error('[api] Unhandled error:', err)
  res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' })
}
