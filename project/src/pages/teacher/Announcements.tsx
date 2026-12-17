import { lb, must } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import type { Announcement } from '../../lib/types'
import { Empty, ErrorNote, Field, PageHeader, formValues, formatDate, useAction } from '../../components/ui'
import { DeleteButton } from './shared'

export function Announcements() {
  const posting = useAction()
  const deleting = useAction()
  const { data, error, loading } = useLiveQuery(
    () => must(lb.from<Announcement>('announcements').select().order('created_at', { ascending: false })),
    ['announcements'],
  )

  async function post(title: string, body: string, form: HTMLFormElement) {
    if (!title || !body) throw new Error('Enter a title and a message.')
    // The author column defaults to auth.email() in the database
    await must(lb.from<Announcement>('announcements').insert({ title, body }))
    form.reset()
  }

  return (
    <>
      <PageHeader title="Announcements" />
      <div className="grid-2">
        <form className="card stack" onSubmit={e => {
          const form = e.currentTarget
          const { title, body } = formValues(e)
          void posting.run(() => post(title, body, form))
        }}>
          <h2>New announcement</h2>
          <Field label="Title"><input name="title" required /></Field>
          <Field label="Message" hint="All active students see it straight away."><textarea name="body" required /></Field>
          <ErrorNote message={posting.error} />
          <div className="row"><button className="btn primary" disabled={posting.busy}>{posting.busy ? 'Posting…' : 'Post announcement'}</button></div>
        </form>

        <section className="card">
          <h2>Posted</h2>
          <ErrorNote message={deleting.error ?? error} />
          {loading && <Empty>Loading announcements…</Empty>}
          {data?.length === 0 && <Empty>Nothing posted yet.</Empty>}
          <ul className="list">
            {data?.map(a => (
              <li key={a.id}>
                <div>
                  <strong>{a.title}</strong>
                  {a.body.split('\n').map((line, i) => <p key={i}>{line}</p>)}
                  <div className="muted">{a.author}, {formatDate(a.created_at)}</div>
                </div>
                <DeleteButton disabled={deleting.busy}
                  onDelete={() => deleting.run(() => must(lb.from('announcements').delete().eq('id', a.id)))} />
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  )
}
