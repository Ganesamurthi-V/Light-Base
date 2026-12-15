export const COLUMN_TYPES = [
  'text', 'varchar(255)', 'uuid', 'int4', 'int8', 'float8', 'numeric', 'bool',
  'timestamptz', 'timestamp', 'date', 'time', 'jsonb', 'json', 'bytea', 'text[]', 'int4[]',
]

export const DEFAULT_SUGGESTIONS: Record<string, string[]> = {
  uuid: ['gen_random_uuid()'],
  timestamptz: ['now()'],
  timestamp: ['now()'],
  date: ['current_date'],
  bool: ['true', 'false'],
  jsonb: [`'{}'::jsonb`, `'[]'::jsonb`],
  text: [`''`],
  int4: ['0'],
  int8: ['0'],
}

export const FILTER_OPS: { op: string; label: string }[] = [
  { op: 'eq', label: '=' },
  { op: 'neq', label: '≠' },
  { op: 'gt', label: '>' },
  { op: 'gte', label: '≥' },
  { op: 'lt', label: '<' },
  { op: 'lte', label: '≤' },
  { op: 'ilike', label: 'ilike' },
  { op: 'like', label: 'like' },
  { op: 'is', label: 'is' },
  { op: 'in', label: 'in' },
]
