import { BadRequestError } from '@supabase-lite/core'

const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_$]*$/

/** Validate a user-supplied identifier (table/column name) */
export function assertIdentifier(name: string, what = 'identifier'): string {
  if (typeof name !== 'string' || !IDENT_RE.test(name) || name.length > 63) {
    throw new BadRequestError(`Invalid ${what}: ${name}`)
  }
  return name
}

/** Quote an identifier for safe interpolation into SQL */
export function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`
}

/** Validate + quote */
export function ident(name: string, what?: string): string {
  return quoteIdent(assertIdentifier(name, what))
}

/** Quote a string literal (only for statements that cannot take bind params, e.g. DDL) */
export function quoteLiteral(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`
}
