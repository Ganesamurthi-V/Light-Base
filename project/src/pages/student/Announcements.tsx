import { Empty, ErrorNote, PageHeader, formatDate } from '../../components/ui'
import { lb, must } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import type { Announcement } from '../../lib/types'

export function Announcements() {
  const { data, error, loading } = useLiveQuery(
    () => must(lb.from<Announcement>('announcements').select().order('created_at', { ascending: false })),
    ['announcements'],
  )
  return (
    <>
      <PageHeader title="Announcements" />
      <ErrorNote message={error} />
      {loading && <p className="muted">Loading announcements…</p>}
      {data?.length === 0 && <Empty>No announcements yet. New ones appear here as soon as they are posted.</Empty>}
      {data?.map(a => (
        <article key={a.id} className="card stack">
          <h2>{a.title}</h2>
          {a.body.split(/\n+/).map((line, i) => <p key={i}>{line}</p>)}
          <p className="muted">{a.author}, {formatDate(a.created_at)}</p>
        </article>
      ))}
    </>
  )
}
