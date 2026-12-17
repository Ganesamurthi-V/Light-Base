import { lb, must } from '../../lib/lightbase'
import { useLiveQuery } from '../../lib/live'
import type { Material } from '../../lib/types'
import { Empty, ErrorNote, Field, PageHeader, formValues, formatDate, formatSize, useAction } from '../../components/ui'
import { DeleteButton } from './shared'

const FILE_MAX = 20 * 1024 * 1024

export function Materials() {
  const uploading = useAction()
  const action = useAction()
  const { data, error, loading } = useLiveQuery(
    () => must(lb.from<Material>('materials').select().order('created_at', { ascending: false })),
    ['materials'],
  )

  async function upload(title: string, file: File, form: HTMLFormElement) {
    if (!title) throw new Error('Enter a title.')
    if (file.size === 0) throw new Error('That file is empty.')
    if (file.size > FILE_MAX) throw new Error('The file must be 20 MB or smaller.')

    const path = `${crypto.randomUUID()}/${file.name.replace(/[^\w.-]+/g, '_')}`
    await must(lb.storage.from('materials').upload(path, file))
    const { error } = await lb.from<Material>('materials').insert({ title, path, file_name: file.name, size: file.size })
    if (error) {
      await lb.storage.from('materials').remove([path])
      throw new Error(error.message)
    }
    form.reset()
  }

  async function download(m: Material) {
    const { signedUrl } = await must(lb.storage.from('materials').createSignedUrl(m.path, 60))
    // `download` makes the API send the file as an attachment, so this page stays open
    window.location.assign(`${signedUrl}&download=${encodeURIComponent(m.file_name)}`)
  }

  // File first: storage only lets the person who uploaded it delete it, and then the row must stay
  async function remove(m: Material) {
    await must(lb.storage.from('materials').remove([m.path]))
    await must(lb.from('materials').delete().eq('id', m.id))
  }

  return (
    <>
      <PageHeader title="Materials" />
      <form className="card stack" onSubmit={e => {
        const form = e.currentTarget
        const file = new FormData(form).get('file') as File
        const { title } = formValues(e)
        void uploading.run(() => upload(title, file, form))
      }}>
        <h2>Upload a file</h2>
        <Field label="Title"><input name="title" required /></Field>
        <Field label="File" hint="Up to 20 MB. Only signed-in users can open it."><input name="file" type="file" required /></Field>
        <ErrorNote message={uploading.error} />
        <div className="row"><button className="btn primary" disabled={uploading.busy}>{uploading.busy ? 'Uploading…' : 'Upload'}</button></div>
      </form>

      <ErrorNote message={action.error ?? error} />
      {loading && <Empty>Loading materials…</Empty>}
      {data?.length === 0 && <Empty>No materials uploaded yet.</Empty>}
      {!!data?.length && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Title</th><th>File</th><th className="num">Size</th><th>Uploaded</th><th>Actions</th></tr></thead>
            <tbody>
              {data.map(m => (
                <tr key={m.id}>
                  <td>{m.title}</td>
                  <td>{m.file_name}</td>
                  <td className="num">{formatSize(m.size)}</td>
                  <td>{formatDate(m.created_at)}</td>
                  <td>
                    <button className="btn small" disabled={action.busy} onClick={() => action.run(() => download(m))}>Download</button>
                    {' '}<DeleteButton disabled={action.busy} onDelete={() => action.run(() => remove(m))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
