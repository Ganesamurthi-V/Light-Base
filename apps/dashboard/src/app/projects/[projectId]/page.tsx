'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { adminApi, API_URL, type Overview } from '@/lib/api'
import { formatBytes, formatNumber } from '@/lib/format'
import { useProject } from '@/components/ProjectContext'
import { CopyField, ErrorBox, Loading, PageHeader, StatCard } from '@/components/ui'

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
    <>
      <PageHeader index="01. Overview" title={project.name} description="Health and usage of this project over the last 24 hours." />
      <div className="p-6 md:p-8 space-y-8">
        <ErrorBox error={error} />
        {!data && !error && <Loading />}
        {data && (
          <>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-0 border-l-2 border-t-2 border-black [&>*]:border-l-0 [&>*]:border-t-0">
              <StatCard accent label="API requests · 24h" value={formatNumber(data.requests.total)}
                sub={`${data.requests.errors} errors · ${data.requests.avg_ms} ms avg`} />
              <StatCard label="Tables" value={data.database.tables} sub={`${formatNumber(data.database.rows)} rows · ${formatBytes(data.database.size)}`} />
              <StatCard label="Users" value={formatNumber(data.auth.total)} sub={`${data.auth.last_7d} new this week · ${data.auth.active_24h} active today`} />
              <StatCard label="Storage" value={formatBytes(data.storage.size)} sub={`${data.storage.objects} files in ${data.storage.buckets} buckets`} />
            </div>

            <div className="grid lg:grid-cols-12 gap-8">
              <section className="lg:col-span-8 card">
                <div className="flex items-center justify-between px-5 py-4 border-b-2 border-black">
                  <h2 className="text-sm font-black uppercase tracking-[0.06em]"><span className="text-swiss-accent mr-2">02.</span>Requests per hour</h2>
                  <div className="flex items-center gap-4 text-[10px] font-bold uppercase tracking-label">
                    <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-black" />OK</span>
                    <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-swiss-accent" />Errors</span>
                  </div>
                </div>
                <RequestChart hourly={data.requests.hourly} />
              </section>

              <section className="lg:col-span-4 card-muted swiss-dots">
                <div className="px-5 py-4 border-b-2 border-black">
                  <h2 className="text-sm font-black uppercase tracking-[0.06em]"><span className="text-swiss-accent mr-2">03.</span>Connect</h2>
                </div>
                <div className="p-5 space-y-4">
                  <div><p className="label">API URL</p><CopyField value={API_URL} /></div>
                  <div><p className="label">Project ID</p><CopyField value={project.id} /></div>
                  <div><p className="label">Anon key</p><CopyField value={project.anon_key} /></div>
                  <p className="text-xs text-swiss-dim">Realtime: {data.realtime.connections} open connections, {data.realtime.subscriptions} subscriptions.</p>
                </div>
              </section>
            </div>

            <section>
              <h2 className="text-sm font-black uppercase tracking-[0.06em] mb-3"><span className="text-swiss-accent mr-2">04.</span>Next steps</h2>
              <ul className="grid md:grid-cols-3 border-l-2 border-t-2 border-black">
                {[
                  ['Create a table', 'Design your schema visually or in SQL.', `${base}/database`],
                  ['Secure it', 'Add row level security policies.', `${base}/policies`],
                  ['Ship it', 'Copy the generated API docs into your app.', `${base}/docs`],
                ].map(([t, d, href]) => (
                  <li key={href} className="border-r-2 border-b-2 border-black">
                    <Link href={href} className="group flex items-start justify-between gap-4 p-5 h-full hover:bg-swiss-accent hover:text-white transition-colors duration-150">
                      <div>
                        <p className="font-black uppercase tracking-tight">{t}</p>
                        <p className="text-xs mt-1 opacity-70">{d}</p>
                      </div>
                      <ArrowUpRight size={18} className="-rotate-45 group-hover:rotate-0 transition-transform duration-200 shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </>
  )
}

function RequestChart({ hourly }: { hourly: Overview['requests']['hourly'] }) {
  const max = Math.max(1, ...hourly.map(h => h.total))
  return (
    <div className="p-5">
      <div className="relative h-48 flex items-end gap-[3px] border-b-2 border-black swiss-grid-pattern" role="img"
        aria-label={`Requests per hour, peak ${max}`}>
        {hourly.map(h => {
          const ok = h.total - h.errors
          return (
            <div key={h.hour} className="group relative flex-1 flex flex-col justify-end h-full">
              <div className="bg-swiss-accent" style={{ height: `${(h.errors / max) * 100}%` }} />
              <div className="bg-black group-hover:bg-neutral-600" style={{ height: `${(ok / max) * 100}%` }} />
              <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block whitespace-nowrap bg-black text-white text-[10px] font-mono px-2 py-1 z-10">
                {new Date(h.hour).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {h.total} req · {h.errors} err
              </div>
            </div>
          )
        })}
        <span className="absolute top-1 left-1 text-[10px] font-mono text-swiss-dim">{max}</span>
      </div>
      <div className="flex justify-between mt-2 text-[10px] font-mono text-swiss-dim">
        <span>−24h</span><span>−12h</span><span>now</span>
      </div>
    </div>
  )
}
