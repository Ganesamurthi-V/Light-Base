'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { Radio, Pause, Play, Trash2 } from 'lucide-react'
import { adminApi, API_URL } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { EmptyState, ErrorBox, Loading, PageHeader, StatCard, Toggle } from '@/components/ui'
import { toast } from '@/lib/toast'

type Info = { connections: number; subscriptions: number; tables: { name: string; realtime_enabled: boolean; rls_enabled: boolean }[] }
interface ChangeEvent { at: string; table: string; type: string; record: unknown; old: unknown }

export default function RealtimePage() {
  const { project } = useProject()
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState<unknown>(null)

  const load = useCallback(async () => {
    if (!project) return
    try { setInfo(await adminApi(project.id).realtime()) } catch (e) { setError(e) }
  }, [project])
  useEffect(() => { load(); const t = setInterval(load, 10_000); return () => clearInterval(t) }, [load])

  async function toggle(table: string, enabled: boolean) {
    try { await adminApi(project!.id).updateTable(table, { realtime_enabled: enabled }); toast.success(`Realtime ${enabled ? 'on' : 'off'} for ${table}`); load() }
    catch (e) { toast.error(e) }
  }

  if (!project) return null
  return (
    <>
      <PageHeader index="07. Realtime" title="Realtime"
        description="Clients subscribe to inserts, updates and deletes over WebSocket. Delivery respects row level security: each client only receives rows it could select." />
      <div className="p-6 md:p-8 space-y-8">
        <ErrorBox error={error} />
        {!info ? <Loading /> : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              <StatCard accent label="Open connections" value={info.connections} />
              <StatCard label="Subscriptions" value={info.subscriptions} />
              <StatCard label="Tables broadcasting" value={`${info.tables.filter(t => t.realtime_enabled).length} / ${info.tables.length}`} />
            </div>
            <div className="grid lg:grid-cols-12 gap-8">
              <section className="lg:col-span-5 card self-start">
                <div className="px-5 py-4 border-b border-line"><h2 className="text-sm font-medium tracking-[0.06em]">Tables</h2></div>
                {info.tables.length === 0 ? <p className="p-5 hint">No tables yet.</p> : (
                  <ul className="divide-y divide-line">
                    {info.tables.map(t => (
                      <li key={t.name} className="flex items-center gap-3 px-5 py-3">
                        <span className="font-mono text-sm flex-1 truncate">{t.name}</span>
                        {!t.rls_enabled && <span className="badge-red" title="Without RLS every subscriber receives every row">No RLS</span>}
                        <Toggle checked={t.realtime_enabled} onChange={v => toggle(t.name, v)} label={`Realtime for ${t.name}`} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <Inspector projectId={project.id} serviceKey={project.service_role_key} tables={info.tables.filter(t => t.realtime_enabled).map(t => t.name)} />
            </div>
          </>
        )}
      </div>
    </>
  )
}

function Inspector({ projectId, serviceKey, tables }: { projectId: string; serviceKey: string; tables: string[] }) {
  const [events, setEvents] = useState<ChangeEvent[]>([])
  const [status, setStatus] = useState<'connecting' | 'live' | 'closed'>('closed')
  const [paused, setPaused] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const pausedRef = useRef(false)
  pausedRef.current = paused
  const tablesKey = tables.join(',')

  useEffect(() => {
    if (!tablesKey) { setStatus('closed'); return }
    const wsUrl = API_URL.replace(/^http/, 'ws') + `/realtime/v1/websocket?project_id=${projectId}&apikey=${encodeURIComponent(serviceKey)}`
    let ws: WebSocket | null = null
    let stopped = false
    let retry: ReturnType<typeof setTimeout>
    const connect = () => {
      setStatus('connecting')
      ws = new WebSocket(wsUrl)
      ws.onopen = () => {
        setStatus('live')
        for (const t of tablesKey.split(',')) ws!.send(JSON.stringify({ type: 'subscribe', id: `inspector:${t}`, table: t, event: '*' }))
      }
      ws.onmessage = (m) => {
        try {
          const msg = JSON.parse(m.data)
          if (msg.type !== 'change' || pausedRef.current) return
          const p = msg.payload
          setEvents(ev => [{ at: p.commit_timestamp ?? new Date().toISOString(), table: p.table, type: p.type, record: p.new_record, old: p.old_record }, ...ev].slice(0, 200))
        } catch { /* ignore */ }
      }
      ws.onclose = () => { setStatus('closed'); if (!stopped) retry = setTimeout(connect, 3000) }
    }
    connect()
    return () => { stopped = true; clearTimeout(retry); ws?.close() }
  }, [projectId, serviceKey, tablesKey])

  return (
    <section className="lg:col-span-7 card flex flex-col min-h-[420px]">
      <div className="flex items-center gap-3 px-5 py-4 border-b border-line">
        <h2 className="text-sm font-medium tracking-[0.06em]">Live inspector</h2>
        <span className={clsx('flex items-center gap-1.5 text-xs font-medium  ', status === 'live' ? 'text-brand' : 'text-dim')}>
          <span className={clsx('h-2 w-2 rounded-full', status === 'live' ? 'bg-brand animate-pulse' : 'bg-line-strong')} />{status}
        </span>
        <div className="ml-auto flex gap-1">
          <button className="btn-secondary btn-sm" onClick={() => setPaused(p => !p)}>{paused ? <Play size={13} /> : <Pause size={13} />} {paused ? 'Resume' : 'Pause'}</button>
          <button className="btn-secondary btn-sm" onClick={() => setEvents([])} aria-label="Clear"><Trash2 size={13} /></button>
        </div>
      </div>
      {tables.length === 0 ? (
        <EmptyState icon={<Radio size={20} />} title="Nothing to listen to">Enable realtime on a table to watch its changes stream in here.</EmptyState>
      ) : events.length === 0 ? (
        <div className="flex-1 p-6"><p className="hint">Listening to {tables.join(', ')} as service role. Insert or update a row to see it here.</p></div>
      ) : (
        <ul className="flex-1 overflow-y-auto max-h-[520px] divide-y divide-line">
          {events.map((e, i) => (
            <li key={i}>
              <button className="w-full flex items-center gap-3 px-5 py-2 text-left hover:bg-surface-2" onClick={() => setOpen(open === i ? null : i)}>
                <span className={clsx('w-16 text-center text-xs font-medium   py-0.5 border',
                  e.type === 'INSERT' ? 'border-brand/40 text-brand bg-brand/10' : e.type === 'DELETE' ? 'border-danger/40 text-danger bg-danger/10' : 'border-line-strong text-fg-light bg-surface-3')}>{e.type}</span>
                <span className="font-mono text-sm">{e.table}</span>
                <span className="ml-auto font-mono text-xs text-dim">{new Date(e.at).toLocaleTimeString()}</span>
              </button>
              {open === i && (
                <pre className="px-5 pb-3 text-xs font-mono whitespace-pre-wrap break-all">{JSON.stringify({ new: e.record, old: e.old }, null, 2)}</pre>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
