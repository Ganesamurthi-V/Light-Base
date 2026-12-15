import type { Fetch, SLError } from './types.js'

export interface Result<T> {
  data: T | null
  error: SLError | null
}

export async function parseError(res: Response): Promise<SLError> {
  let body: any = null
  try {
    body = await res.json()
  } catch { /* not JSON */ }
  return {
    message: body?.error ?? body?.message ?? res.statusText ?? 'Request failed',
    code: body?.code,
    status: res.status,
    details: body?.details ?? body?.detail ?? null,
    hint: body?.hint ?? null,
    fields: body?.fields,
  }
}

export function networkError(e: unknown): SLError {
  return { message: e instanceof Error ? e.message : String(e), code: 'NETWORK_ERROR', status: 0 }
}

export async function requestJson<T>(
  fetchImpl: Fetch,
  url: string,
  init: RequestInit & { headers: Record<string, string> },
): Promise<Result<T>> {
  try {
    const res = await fetchImpl(url, init)
    if (!res.ok) return { data: null, error: await parseError(res) }
    const text = await res.text()
    return { data: (text ? JSON.parse(text) : null) as T, error: null }
  } catch (e) {
    return { data: null, error: networkError(e) }
  }
}
