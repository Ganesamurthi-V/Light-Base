'use client'
import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { RefreshCw, Trash2, Search, ChevronLeft, ChevronRight } from 'lucide-react'
import { adminApi, type RequestLog } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { ErrorBox, Loading, PageHeader, Toggle } from '@/components/ui'
import { confirm } from '@/components/Confirm'
import { toast } from '@/lib/toast'

const PAGE = 100
const statusClass = (s: number) => s >= 500 ? 'badge-red' : s >= 400 ? 'badge-amber' : 'badge-green'

export default function LogsPage() {
  const { project } = useProject()
  const [logs, setLogs] = useState<RequestLog[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const [status, setStatus] = useState('')
  const [method, setMethod] = useState('')
  const [since, setSince] = useState('24h')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const [live, setLive] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  const sinceIso = useCallback(() => {
    const h = { '1h': 1, '24h': 24, '7d': 168, '30d': 720 }[since]
    return h ? new Date(Date.now() - h * 3600_000).toISOString() : undefined
  }, [since])

  const load = useCallback(async () => {
    if (!project) return
    try {
      const r = await adminApi(project.id).logs({ status, method, search: q, since: sinceIso(), limit: PAGE, offset: page * PAGE })
      setLogs(r.logs); setTotal(r.total); setError(null)
    } catch (e) { setError(e) }
  }, [project, status, method, q, sinceIso, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!live) return; const t = setInterval(load, 3000); return () => clearInterval(t) }, [live, load])
  useEffect(() => { const t = setTimeout(() => { setPage(0); setQ(search) }, 300); return () => clearTimeout(t) }, [search])

  async function clear() {
    if (!await confirm({ title: 'Clear all logs?', danger: true, confirmText: 'Clear logs' })) return
    try { await adminApi(project!.id).clearLogs(); toast.success('Logs cleared'); load() } catch (e) { toast.error(e) }
  }

  if (!project) return null
  const pages = Math.max(1, Math.ceil(total / PAGE))
  return (
    <>
      <PageHeader index="08. Observability" title="Logs" description="Every request to this project’s REST, auth and storage APIs. API keys and tokens are masked." />
      <div className="flex flex-wrap items-center gap-2 px-6 md:px-8 py-3 border-b border-line bg-surface-2">
        <div className="relative">
          <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-dim" />
          <input className="input h-8 w-56 pl-7" placeholder="Search path" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search path" />
        </div>
        <select className="input h-8 w-36" value={status} onChange={e => { setPage(0); setStatus(e.target.value) }} aria-label="Status">
          <option value="">All status</option><option value="2xx">2xx</option><option value="3xx">3xx</option><option value="4xx">4xx</option><option value="5xx">5xx</option><option value="error">Errors</option>
        </select>
        <select className="input h-8 w-36" value={method} onChange={e => { setPage(0); setMethod(e.target.value) }} aria-label="Method">
          <option value="">Method</option>{['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'].map(m => <option key={m}>{m}</option>)}
        </select>
        <div className="flex rounded-md border border-line-strong bg-surface-2 overflow-hidden">
          {['1h', '24h', '7d', '30d'].map(s => (
            <button key={s} onClick={() => { setPage(0); setSince(s) }} className={clsx('px-3 h-7 text-xs font-medium  border-r last:border-r-0 border-line', since === s ? 'bg-surface-3 text-fg' : 'bg-surface hover:bg-surface-2')}>{s}</button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-xs font-medium ml-2">Live <Toggle checked={live} onChange={setLive} label="Live tail" /></label>
        <div className="ml-auto flex gap-2">
          <button className="btn-secondary btn-sm" onClick={load} aria-label="Refresh"><RefreshCw size={13} /></button>
          <button className="btn-secondary btn-sm" onClick={clear}><Trash2 size={13} /> Clear</button>
        </div>
      </div>
      <div className="p-6 md:p-8 space-y-3">
        <ErrorBox error={error} />
        {!logs ? <Loading /> : (
          <div className="border border-line overflow-x-auto">
            <table className="data-table min-w-[820px]">
              <thead><tr><th>Time</th><th>Status</th><th>Method</th><th>Path</th><th>Role</th><th className="text-right">Duration</th></tr></thead>
              <tbody>
                {logs.length === 0 && <tr><td colSpan={6} className="!py-10 text-center hint">No requests in this window.</td></tr>}
                {logs.map(l => (
                  <>
                    <tr key={l.id} className="cursor-pointer" onClick={() => setOpen(open === l.id ? null : l.id)}>
                      <td className="font-mono text-xs whitespace-nowrap">{new Date(l.created_at).toLocaleString()}</td>
                      <td><span className={clsx('inline-block px-1.5 text-xs font-medium font-mono', statusClass(l.status))}>{l.status}</span></td>
                      <td className="font-mono text-xs font-medium">{l.method}</td>
                      <td className="font-mono text-xs max-w-[420px] truncate" title={l.path}>{l.path}</td>
                      <td className="font-mono text-xs">{l.role ?? '—'}</td>
                      <td className="font-mono text-xs text-right">{l.duration_ms} ms</td>
                    </tr>
                    {open === l.id && (
                      <tr key={`${l.id}-d`} className="!bg-surface-2">
                        <td colSpan={6} className="font-mono text-xs space-y-1 !py-3">
                          <p className="break-all"><b>Path</b> {l.path}</p>
                          <p><b>IP</b> {l.ip ?? '—'}</p>
                          <p className="break-all"><b>User agent</b> {l.user_agent ?? '—'}</p>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <div className="flex items-center justify-end gap-2 text-xs font-mono">
            <span>{total} requests</span>
            <button className="btn-icon btn-secondary" disabled={page === 0} onClick={() => setPage(p => p - 1)} aria-label="Previous"><ChevronLeft size={14} /></button>
            <span>{page + 1} / {pages}</span>
            <button className="btn-icon btn-secondary" disabled={page + 1 >= pages} onClick={() => setPage(p => p + 1)} aria-label="Next"><ChevronRight size={14} /></button>
          </div>
        )}
      </div>
    </>
  )
}
