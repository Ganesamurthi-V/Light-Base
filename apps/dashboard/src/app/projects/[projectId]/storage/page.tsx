'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Plus, Upload, Folder, FolderPlus, File as FileIcon, FileImage, Trash2, Download, Link2, Globe, Lock, Settings2,
  ChevronRight, RefreshCw, Search, X, PencilLine, HardDrive,
} from 'lucide-react'
import { storageApi, type Bucket, type StorageObject } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { EmptyState, ErrorBox, Field, Loading, Spinner, Toggle } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { confirm } from '@/components/Confirm'
import { toast } from '@/lib/toast'
import { downloadBlob, formatBytes, formatDate } from '@/lib/format'

const PLACEHOLDER = '.emptyFolderPlaceholder'
const baseName = (n: string) => n.split('/').pop() ?? n

export default function StoragePage() {
  const { project } = useProject()
  const [buckets, setBuckets] = useState<Bucket[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [bucketModal, setBucketModal] = useState<Bucket | null | undefined>(undefined)

  const load = useCallback(async () => {
    if (!project) return
    try {
      const b = await storageApi(project.id).buckets()
      setBuckets(b)
      setSelected(s => (s && b.some(x => x.name === s) ? s : b[0]?.name ?? null))
    } catch (e) { setError(e) }
  }, [project])
  useEffect(() => { load() }, [load])

  if (!project) return null
  const bucket = buckets?.find(b => b.name === selected) ?? null

  return (
    <div className="flex flex-col md:flex-row h-full min-h-0">
      <aside className="md:w-64 shrink-0 border-b-4 md:border-b-0 md:border-r-4 border-black flex flex-col">
        <div className="p-4 border-b-2 border-black swiss-dots">
          <p className="eyebrow mb-1">05. Storage</p>
          <h1 className="text-2xl font-black uppercase tracking-tighter">Buckets</h1>
          <button className="btn-primary w-full mt-4" onClick={() => setBucketModal(null)}><Plus size={14} /> New bucket</button>
        </div>
        <ul className="flex-1 overflow-y-auto max-h-48 md:max-h-none">
          {!buckets && !error && <li><Loading /></li>}
          {buckets?.map(b => (
            <li key={b.id}>
              <button onClick={() => setSelected(b.name)}
                className={clsx('w-full flex items-center gap-2 px-4 h-11 text-left text-sm border-b border-swiss-soft transition-colors duration-150',
                  b.name === selected ? 'bg-black text-white' : 'hover:bg-swiss-muted')}>
                {b.public ? <Globe size={13} /> : <Lock size={13} />}
                <span className="font-mono truncate flex-1">{b.name}</span>
                <span className={clsx('text-[10px]', b.name === selected ? 'text-white/60' : 'text-swiss-dim')}>{b.object_count ?? 0}</span>
              </button>
            </li>
          ))}
          {buckets?.length === 0 && <li className="p-4 hint">No buckets yet.</li>}
        </ul>
      </aside>
      <section className="flex-1 min-w-0 min-h-0 flex flex-col">
        <ErrorBox error={error} />
        {buckets && buckets.length === 0 && (
          <EmptyState icon={<HardDrive size={20} />} title="Store files"
            action={<button className="btn-primary" onClick={() => setBucketModal(null)}><Plus size={14} /> Create a bucket</button>}>
            Buckets hold files. Public buckets serve files to anyone with the URL; private buckets need a signed URL or an authenticated request.
          </EmptyState>
        )}
        {bucket && <Browser key={bucket.id} projectId={project.id} bucket={bucket} onEdit={() => setBucketModal(bucket)} onChanged={load} />}
      </section>
      <BucketModal projectId={project.id} bucket={bucketModal ?? null} open={bucketModal !== undefined}
        onClose={() => setBucketModal(undefined)} onSaved={(name) => { load().then(() => name && setSelected(name)) }} />
    </div>
  )
}

function Browser({ projectId, bucket, onEdit, onChanged }: { projectId: string; bucket: Bucket; onEdit: () => void; onChanged: () => void }) {
  const api = storageApi(projectId)
  const [prefix, setPrefix] = useState('')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<{ folders: string[]; objects: StorageObject[] } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [uploading, setUploading] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [preview, setPreview] = useState<StorageObject | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      const r = await storageApi(projectId).list(bucket.name, prefix, search)
      setData({ folders: r.folders, objects: r.objects.filter(o => baseName(o.name) !== PLACEHOLDER) })
      setPicked(new Set()); setError(null)
    } catch (e) { setError(e) }
  }, [projectId, bucket.name, prefix, search])
  useEffect(() => { const t = setTimeout(load, search ? 250 : 0); return () => clearTimeout(t) }, [load, search])

  async function upload(files: FileList | File[]) {
    const list = Array.from(files)
    try {
      for (const [i, f] of list.entries()) {
        setUploading(`${i + 1}/${list.length} · ${f.name}`)
        await api.upload(bucket.name, prefix + f.name, f)
      }
      toast.success(`Uploaded ${list.length} file${list.length > 1 ? 's' : ''}`)
    } catch (e) { toast.error(e) } finally {
      setUploading(null); load(); onChanged()
    }
  }

  async function newFolder() {
    const name = window.prompt('Folder name')?.trim().replace(/\//g, '')
    if (!name) return
    try {
      await api.upload(bucket.name, `${prefix}${name}/${PLACEHOLDER}`, new File([''], PLACEHOLDER, { type: 'text/plain' }))
      setPrefix(`${prefix}${name}/`)
    } catch (e) { toast.error(e) }
  }

  async function removeObjects(names: string[]) {
    const ok = await confirm({ title: `Delete ${names.length} file${names.length > 1 ? 's' : ''}?`, danger: true, confirmText: 'Delete',
      message: names.length === 1 ? <span className="font-mono">{names[0]}</span> : undefined })
    if (!ok) return
    try { await api.remove(bucket.name, names); toast.success('Deleted'); setPreview(null); load(); onChanged() } catch (e) { toast.error(e) }
  }

  async function removeFolder(folder: string) {
    const ok = await confirm({ title: `Delete folder ${folder}?`, danger: true, confirmText: 'Delete folder', message: 'Every file inside it is deleted.' })
    if (!ok) return
    try {
      const all: string[] = []
      const walk = async (p: string) => {
        const r = await api.list(bucket.name, p)
        all.push(...r.objects.map(o => o.name))
        for (const f of r.folders) await walk(`${p}${f}/`)
      }
      await walk(`${prefix}${folder}/`)
      if (all.length) await api.remove(bucket.name, all)
      toast.success('Folder deleted'); load(); onChanged()
    } catch (e) { toast.error(e) }
  }

  async function rename(o: StorageObject) {
    const to = window.prompt('Move / rename to (full path)', o.name)?.trim()
    if (!to || to === o.name) return
    try { await api.move(bucket.name, o.name, to); toast.success('Moved'); setPreview(null); load() } catch (e) { toast.error(e) }
  }

  async function copyUrl(o: StorageObject) {
    try {
      const url = bucket.public ? api.publicUrl(bucket.name, o.name) : (await api.sign(bucket.name, o.name, 3600)).signedUrl
      await navigator.clipboard.writeText(url)
      toast.success(bucket.public ? 'Public URL copied' : 'Signed URL (1 hour) copied')
    } catch (e) { toast.error(e) }
  }

  async function download(o: StorageObject) {
    try { downloadBlob(await api.download(bucket.name, o.name), baseName(o.name)) } catch (e) { toast.error(e) }
  }

  async function emptyBucket() {
    const ok = await confirm({ title: `Empty ${bucket.name}?`, danger: true, confirmText: 'Empty bucket', typeToConfirm: bucket.name, message: 'Every file in this bucket is deleted.' })
    if (!ok) return
    try { await api.emptyBucket(bucket.id); toast.success('Bucket emptied'); setPrefix(''); load(); onChanged() } catch (e) { toast.error(e) }
  }

  const crumbs = prefix.split('/').filter(Boolean)

  return (
    <div className={clsx('flex flex-col h-full min-h-0 relative', dragging && 'outline outline-4 -outline-offset-4 outline-swiss-accent')}
      onDragOver={e => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
      onDrop={e => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files) }}>
      <div className="flex flex-wrap items-center gap-2 px-5 pt-5 pb-3 border-b-2 border-black">
        <h2 className="text-2xl md:text-3xl font-black tracking-tighter font-mono mr-2">{bucket.name}</h2>
        {bucket.public ? <span className="badge-solid">Public</span> : <span className="badge-gray">Private</span>}
        {bucket.file_size_limit && <span className="badge-gray">≤ {formatBytes(bucket.file_size_limit)}</span>}
        {bucket.allowed_mime_types?.length ? <span className="badge-gray">{bucket.allowed_mime_types.join(', ')}</span> : null}
        <div className="ml-auto flex gap-1">
          <button className="btn-ghost btn-sm" onClick={onEdit}><Settings2 size={13} /> Settings</button>
          <button className="btn-ghost btn-sm" onClick={emptyBucket}>Empty</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b-2 border-black bg-swiss-muted">
        <nav className="flex items-center gap-1 text-sm font-mono min-w-0 flex-wrap" aria-label="Path">
          <button className="hover:text-swiss-accent font-bold" onClick={() => setPrefix('')}>{bucket.name}</button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1"><ChevronRight size={12} />
              <button className="hover:text-swiss-accent" onClick={() => setPrefix(crumbs.slice(0, i + 1).join('/') + '/')}>{c}</button>
            </span>
          ))}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-swiss-dim" />
            <input className="input h-8 w-44 pl-7" placeholder="Search files" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search files" />
          </div>
          <button className="btn-secondary btn-sm" onClick={load} aria-label="Refresh"><RefreshCw size={13} /></button>
          <button className="btn-secondary btn-sm" onClick={newFolder}><FolderPlus size={13} /> Folder</button>
          <button className="btn-primary btn-sm" onClick={() => fileRef.current?.click()} disabled={!!uploading}>
            {uploading ? <Spinner size={13} /> : <Upload size={13} />} Upload
          </button>
          <input ref={fileRef} type="file" multiple hidden onChange={e => { if (e.target.files?.length) upload(e.target.files); e.target.value = '' }} />
        </div>
      </div>
      {uploading && <div className="px-5 py-1.5 bg-black text-white text-xs font-mono">Uploading {uploading}</div>}
      {picked.size > 0 && (
        <div className="flex items-center gap-3 px-5 py-2 bg-swiss-accent text-white text-xs font-bold uppercase tracking-label">
          {picked.size} selected
          <button className="underline" onClick={() => removeObjects([...picked])}>Delete</button>
          <button className="underline ml-auto" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}

      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 overflow-auto">
          {error ? <div className="p-5"><ErrorBox error={error} /></div> : !data ? <Loading /> : (
            data.folders.length === 0 && data.objects.length === 0 ? (
              <div className="m-5 border-2 border-dashed border-black p-10 text-center">
                <Upload className="mx-auto mb-3" />
                <p className="font-black uppercase tracking-tight">{search ? 'No files match' : 'Drop files here'}</p>
                <p className="hint mt-1">or use the Upload button. Files are stored under <span className="code">{prefix || '/'}</span></p>
              </div>
            ) : (
              <table className="data-table min-w-[640px]">
                <thead><tr><th className="w-10" /><th>Name</th><th>Type</th><th>Size</th><th>Updated</th><th /></tr></thead>
                <tbody>
                  {data.folders.map(f => (
                    <tr key={`d-${f}`} className="cursor-pointer" onClick={() => setPrefix(`${prefix}${f}/`)}>
                      <td><Folder size={15} /></td>
                      <td className="font-bold text-sm">{f}/</td><td className="hint">folder</td><td /><td />
                      <td className="text-right">
                        <button className="btn-icon btn-ghost" onClick={e => { e.stopPropagation(); removeFolder(f) }} aria-label={`Delete folder ${f}`}><Trash2 size={13} /></button>
                      </td>
                    </tr>
                  ))}
                  {data.objects.map(o => (
                    <tr key={o.id} className={clsx('cursor-pointer', preview?.id === o.id && '!bg-swiss-muted')} onClick={() => setPreview(o)}>
                      <td onClick={e => e.stopPropagation()}>
                        <input type="checkbox" className="checkbox" aria-label={`Select ${o.name}`} checked={picked.has(o.name)}
                          onChange={() => setPicked(s => { const n = new Set(s); n.has(o.name) ? n.delete(o.name) : n.add(o.name); return n })} />
                      </td>
                      <td className="text-sm"><span className="flex items-center gap-2">
                        {o.content_type.startsWith('image/') ? <FileImage size={14} /> : <FileIcon size={14} />}{baseName(o.name)}</span></td>
                      <td className="font-mono text-xs text-swiss-dim">{o.content_type}</td>
                      <td className="font-mono text-xs whitespace-nowrap">{formatBytes(o.size)}</td>
                      <td className="text-xs whitespace-nowrap">{formatDate(o.updated_at, true)}</td>
                      <td className="text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                        <button className="btn-icon btn-ghost" onClick={() => copyUrl(o)} aria-label="Copy URL"><Link2 size={13} /></button>
                        <button className="btn-icon btn-ghost" onClick={() => download(o)} aria-label="Download"><Download size={13} /></button>
                        <button className="btn-icon btn-ghost" onClick={() => removeObjects([o.name])} aria-label="Delete"><Trash2 size={13} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
        </div>
        {preview && (
          <Preview projectId={projectId} bucket={bucket} object={preview} onClose={() => setPreview(null)}
            onCopy={() => copyUrl(preview)} onDownload={() => download(preview)} onRename={() => rename(preview)} onDelete={() => removeObjects([preview.name])} />
        )}
      </div>
    </div>
  )
}

function Preview({ projectId, bucket, object, onClose, onCopy, onDownload, onRename, onDelete }: {
  projectId: string; bucket: Bucket; object: StorageObject; onClose: () => void
  onCopy: () => void; onDownload: () => void; onRename: () => void; onDelete: () => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const isImage = object.content_type.startsWith('image/')
  useEffect(() => {
    if (!isImage || object.size > 10 * 1024 * 1024) return
    let revoke: string | null = null
    storageApi(projectId).download(bucket.name, object.name).then(b => { revoke = URL.createObjectURL(b); setUrl(revoke) }).catch(() => {})
    return () => { if (revoke) URL.revokeObjectURL(revoke); setUrl(null) }
  }, [projectId, bucket.name, object.name, object.size, isImage])

  return (
    <aside className="hidden lg:flex w-80 shrink-0 flex-col border-l-4 border-black bg-white overflow-y-auto">
      <div className="flex items-center justify-between px-4 h-12 border-b-2 border-black">
        <span className="text-[10px] font-bold uppercase tracking-label">File</span>
        <button className="btn-icon btn-ghost" onClick={onClose} aria-label="Close preview"><X size={14} /></button>
      </div>
      <div className="aspect-square border-b-2 border-black swiss-grid-pattern flex items-center justify-center overflow-hidden">
        {isImage && url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={url} alt={object.name} className="max-h-full max-w-full object-contain" />
          : <FileIcon size={48} strokeWidth={1.25} />}
      </div>
      <dl className="p-4 space-y-3 text-xs">
        <div><dt className="label">Path</dt><dd className="font-mono break-all">{object.name}</dd></div>
        <div className="grid grid-cols-2 gap-3">
          <div><dt className="label">Size</dt><dd className="font-mono">{formatBytes(object.size)}</dd></div>
          <div><dt className="label">Type</dt><dd className="font-mono break-all">{object.content_type}</dd></div>
        </div>
        <div><dt className="label">Owner</dt><dd className="font-mono break-all">{object.owner_id ?? '— (service)'}</dd></div>
        <div><dt className="label">Updated</dt><dd>{formatDate(object.updated_at, true)}</dd></div>
      </dl>
      <div className="grid grid-cols-2 gap-2 p-4 border-t-2 border-black mt-auto">
        <button className="btn-secondary btn-sm" onClick={onCopy}><Link2 size={13} /> {bucket.public ? 'URL' : 'Sign URL'}</button>
        <button className="btn-secondary btn-sm" onClick={onDownload}><Download size={13} /> Download</button>
        <button className="btn-secondary btn-sm" onClick={onRename}><PencilLine size={13} /> Move</button>
        <button className="btn-danger btn-sm" onClick={onDelete}><Trash2 size={13} /> Delete</button>
      </div>
    </aside>
  )
}

function BucketModal({ projectId, bucket, open, onClose, onSaved }: {
  projectId: string; bucket: Bucket | null; open: boolean; onClose: () => void; onSaved: (name?: string) => void
}) {
  const [name, setName] = useState('')
  const [isPublic, setPublic] = useState(false)
  const [limitMb, setLimitMb] = useState('')
  const [mimes, setMimes] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(bucket?.name ?? ''); setPublic(bucket?.public ?? false)
    setLimitMb(bucket?.file_size_limit ? String(bucket.file_size_limit / 1024 / 1024) : '')
    setMimes(bucket?.allowed_mime_types?.join(', ') ?? '')
  }, [open, bucket])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const body = {
      public: isPublic,
      file_size_limit: limitMb ? Math.round(Number(limitMb) * 1024 * 1024) : null,
      allowed_mime_types: mimes.trim() ? mimes.split(',').map(s => s.trim()).filter(Boolean) : null,
    }
    try {
      const api = storageApi(projectId)
      if (bucket) { await api.updateBucket(bucket.id, body); toast.success('Bucket updated'); onSaved() }
      else { const b = await api.createBucket({ name, ...body }); toast.success('Bucket created'); onSaved(b.name) }
      onClose()
    } catch (err) { toast.error(err) } finally { setBusy(false) }
  }

  async function remove() {
    if (!bucket) return
    const ok = await confirm({ title: `Delete bucket ${bucket.name}?`, danger: true, confirmText: 'Delete bucket', typeToConfirm: bucket.name,
      message: 'The bucket and every file in it are deleted permanently.' })
    if (!ok) return
    try { await storageApi(projectId).deleteBucket(bucket.id); toast.success('Bucket deleted'); onSaved(); onClose() } catch (e) { toast.error(e) }
  }

  return (
    <Modal open={open} onClose={onClose} eyebrow="Storage" title={bucket ? `Bucket settings` : 'New bucket'}
      footer={<>
        {bucket && <button className="btn-danger mr-auto" onClick={remove}><Trash2 size={14} /> Delete</button>}
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" form="bucket-form" disabled={busy || !name}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <form id="bucket-form" onSubmit={submit} className="space-y-4">
        <Field label="Name" hint="Lowercase letters, numbers, dots, dashes and underscores. Cannot be changed later.">
          <input className="input font-mono" value={name} disabled={!!bucket} required pattern="[a-z0-9][a-z0-9._\-]*" onChange={e => setName(e.target.value)} placeholder="avatars" />
        </Field>
        <div className="flex items-start justify-between gap-4 border-2 border-black p-3">
          <div><p className="text-sm font-bold">Public bucket</p><p className="hint">Anyone with a file’s URL can download it. Listing and uploads still follow access rules.</p></div>
          <Toggle checked={isPublic} onChange={setPublic} label="Public bucket" />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="File size limit (MB)" hint="Blank = server default"><input className="input" type="number" min={0} step="any" value={limitMb} onChange={e => setLimitMb(e.target.value)} /></Field>
          <Field label="Allowed MIME types" hint="e.g. image/*, application/pdf"><input className="input font-mono" value={mimes} onChange={e => setMimes(e.target.value)} placeholder="any" /></Field>
        </div>
      </form>
    </Modal>
  )
}
