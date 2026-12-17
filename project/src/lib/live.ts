import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangePayload } from '@lightbase/sdk'
import { lb } from './lightbase'

/** Tables with realtime switched on (see scripts/setup.mjs). */
export type LiveTable = 'classes' | 'students' | 'attendance' | 'marks' | 'announcements' | 'materials'
const TABLES: LiveTable[] = ['classes', 'students', 'attendance', 'marks', 'announcements', 'materials']

type Listener = (change: ChangePayload) => void
const listeners = new Set<Listener>()

/** Opens one realtime channel for the whole app. Call once, while signed in. */
export function useLiveConnection(): boolean {
  const [live, setLive] = useState(false)
  useEffect(() => {
    const channel = lb.channel('app')
    for (const table of TABLES) {
      channel.on('postgres_changes', { event: '*', table }, change => listeners.forEach(l => l(change)))
    }
    channel.subscribe(status => setLive(status === 'SUBSCRIBED'))
    return () => { void channel.unsubscribe() }
  }, [])
  return live
}

/** Calls back on every change Lightbase pushes for these tables. RLS decides which rows arrive. */
export function useLive(tables: LiveTable[], onChange: Listener): void {
  const cb = useRef(onChange)
  cb.current = onChange
  const key = tables.join()
  useEffect(() => {
    const l: Listener = change => { if (key.split(',').includes(change.table)) cb.current(change) }
    listeners.add(l)
    return () => { listeners.delete(l) }
  }, [key])
}

/**
 * Loads data and reloads it whenever one of `tables` changes.
 *   const { data, error, reload } = useLiveQuery(() => must(lb.from<Mark>('marks').select()), ['marks'])
 * `deps` re-runs the query when they change (e.g. a selected date).
 */
export function useLiveQuery<T>(load: () => Promise<T>, tables: LiveTable[], deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  const run = useRef(0)

  const reload = useCallback(async () => {
    const id = ++run.current
    try {
      const result = await loadRef.current()
      if (id === run.current) { setData(result); setError(null) }
    } catch (e) {
      if (id === run.current) setError((e as Error).message)
    }
  }, [])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void reload() }, deps)
  useEffect(() => () => { run.current = -1 }, [])

  // A bulk write sends one change per row, so wait for the burst to end
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useLive(tables, () => { clearTimeout(timer.current); timer.current = setTimeout(reload, 150) })
  useEffect(() => () => clearTimeout(timer.current), [])

  return { data, error, loading: data === null && error === null, reload }
}
