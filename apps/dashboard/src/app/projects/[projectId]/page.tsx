'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Archive, ArrowRight, Database, ShieldCheck, Table2, Users, Zap } from 'lucide-react'
import { adminApi, API_URL, type Overview } from '@/lib/api'
import { formatBytes, formatNumber } from '@/lib/format'
import { useProject } from '@/components/ProjectContext'
import { CopyField, ErrorBox, Loading, StatCard } from '@/components/ui'

export default function OverviewPage() {
  const { project } = useProject()
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    if (!project) return
    const load = () => adminApi(project.id).overview().then(setData).catch(setError)
    load()
    const t = setInterval(load, 15_000)
    return () => clearInterval(t)
  }, [project])

  if (!project) return null
  const base = `/projects/${project.id}`

  return (
    <div className="max-w-7xl mx-auto px-6 lg:px-10 py-10 space-y-10">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl text-fg">{project.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-dim">
            <span className="badge-green"><span className="h-1.5 w-1.5 rounded-full bg-brand" />Healthy</span>
            <span className="font-mono">{project.db_schema}</span>
          </div>
        </div>
        <Link href={`${base}/api-keys`} className="btn-secondary"><Zap size={14} /> Connect</Link>
      </header>

      <ErrorBox error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatCard icon={<Zap size={14} />} label="API requests · 24h" value={formatNumber(data.requests.total)}
              sub={`${data.requests.errors} errors · ${data.requests.avg_ms} ms avg`} />
            <StatCard icon={<Database size={14} />} label="Tables" value={data.database.tables} sub={`${formatNumber(data.database.rows)} rows · ${formatBytes(data.database.size)}`} />
            <StatCard icon={<Users size={14} />} label="Users" value={formatNumber(data.auth.total)} sub={`${data.auth.last_7d} new this week · ${data.auth.active_24h} active today`} />
            <StatCard icon={<Archive size={14} />} label="Storage" value={formatBytes(data.storage.size)} sub={`${data.storage.objects} files in ${data.storage.buckets} buckets`} />
          </div>

          <div className="grid lg:grid-cols-3 gap-4">
            <section className="lg:col-span-2 card">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
                <div>
                  <h2 className="text-sm text-fg">API requests</h2>
                  <p className="hint">Per hour, last 24 hours</p>
                </div>
                <div className="flex items-center gap-4 text-xs text-dim">
                  <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-brand" />Success</span>
                  <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-danger" />Error</span>
                </div>
              </div>
              <RequestChart hourly={data.requests.hourly} />
            </section>

            <section className="card">
              <div className="px-5 py-3.5 border-b border-line">
                <h2 className="text-sm text-fg">Project API</h2>
                <p className="hint">Use these to connect from your app</p>
              </div>
              <div className="p-5 space-y-4">
                <div><p className="label">Project URL</p><CopyField value={API_URL} /></div>
                <div><p className="label">Project ID</p><CopyField value={project.id} /></div>
                <div><p className="label">Anon key</p><CopyField value={project.anon_key} /></div>
                <p className="text-xs text-dim">Realtime: {data.realtime.connections} open connections, {data.realtime.subscriptions} subscriptions.</p>
              </div>
            </section>
          </div>

          <section>
            <h2 className="text-base text-fg mb-4">Get started</h2>
            <ul className="grid md:grid-cols-3 gap-4">
              {([
                [Table2, 'Create a table', 'Design your schema visually or in SQL.', `${base}/database`],
                [ShieldCheck, 'Secure your data', 'Add row level security policies.', `${base}/policies`],
                [Zap, 'Connect your app', 'Copy the generated API docs into your app.', `${base}/docs`],
              ] as const).map(([Icon, t, d, href]) => (
                <li key={href}>
                  <Link href={href} className="group flex items-start gap-4 h-full card p-5 hover:bg-surface-2 hover:border-line-strong transition-colors duration-150">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line bg-surface-2 text-brand"><Icon size={16} /></span>
                    <div className="flex-1">
                      <p className="text-sm text-fg">{t}</p>
                      <p className="text-xs text-dim mt-1">{d}</p>
                    </div>
                    <ArrowRight size={16} className="shrink-0 text-dim group-hover:text-fg group-hover:translate-x-0.5 transition-transform" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  )
}

function RequestChart({ hourly }: { hourly: Overview['requests']['hourly'] }) {
  const max = Math.max(1, ...hourly.map(h => h.total))
  return (
    <div className="p-5">
      <div className="relative h-48 flex items-end gap-[3px] border-b border-line" role="img"
        aria-label={`Requests per hour, peak ${max}`}>
        {[0.25, 0.5, 0.75].map(f => (
          <div key={f} aria-hidden className="absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${f * 100}%` }} />
        ))}
        {hourly.map(h => {
          const ok = h.total - h.errors
          return (
            <div key={h.hour} className="group relative flex-1 flex flex-col justify-end h-full">
              <div className="bg-danger/80 rounded-t-sm" style={{ height: `${(h.errors / max) * 100}%` }} />
              <div className="bg-brand/70 group-hover:bg-brand rounded-t-sm" style={{ height: `${(ok / max) * 100}%` }} />
              <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block whitespace-nowrap rounded border border-line-strong bg-surface-3 text-fg text-xs font-mono px-2 py-1 z-10">
                {new Date(h.hour).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {h.total} req · {h.errors} err
              </div>
            </div>
          )
        })}
        <span className="absolute top-0 left-0 text-xs font-mono text-dim">{max}</span>
      </div>
      <div className="flex justify-between mt-2 text-xs font-mono text-dim">
        <span>−24h</span><span>−12h</span><span>now</span>
      </div>
    </div>
  )
}
