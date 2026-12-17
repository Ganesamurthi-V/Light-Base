import { Empty, ErrorNote, PageHeader, formatDate, formatSize, useAction } from '../../components/ui'
import { lb, must } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import type { Material } from '../../lib/types'

/** The bucket is private, so ask for a link that works for 60 seconds and follow it. */
async function download(material: Material) {
  const { signedUrl } = await must(lb.storage.from('materials').createSignedUrl(material.path, 60))
  // A link click, unlike window.open, is not stopped by popup blockers after an await.
  const a = document.createElement('a')
  a.href = `${signedUrl}&download=${encodeURIComponent(material.file_name)}`
  a.click()
}

export function Materials() {
  const { data, error, loading } = useLiveQuery(
    () => must(lb.from<Material>('materials').select().order('created_at', { ascending: false })),
    ['materials'],
  )
  const { run, busy, error: downloadError } = useAction()
  return (
    <>
      <PageHeader title="Materials" />
      <ErrorNote message={error ?? downloadError} />
      {loading && <p className="muted">Loading materials…</p>}
      {data?.length === 0 && <Empty>No materials have been shared yet.</Empty>}
      {data && data.length > 0 && (
        <div className="card">
          <ul className="list">
            {data.map(m => (
              <li key={m.id}>
                <div>
                  {m.title}
                  <div className="muted">{formatSize(m.size)}, {formatDate(m.created_at)}</div>
                </div>
                <button className="btn small" disabled={busy} aria-label={`Download ${m.title}`} onClick={() => run(() => download(m))}>
                  Download
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
