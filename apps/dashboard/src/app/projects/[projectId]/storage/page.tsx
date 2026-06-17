'use client'
import { useParams } from 'next/navigation'
import { useEffect, useState, useRef } from 'react'
import { API_URL } from '@/lib/api'
import { useAuthStore } from '@/lib/authStore'
import {
  HardDrive, Plus, FolderOpen, Upload, Trash2,
  File, Image, Film, FileText, Loader2
} from 'lucide-react'

interface Bucket { id: string; name: string; public: boolean; created_at: string }
interface StorageObject {
  id: string; name: string; content_type: string; size: number; created_at: string
}

function fileIcon(contentType: string) {
  if (contentType.startsWith('image/')) return <Image size={14} className="text-blue-400" />
  if (contentType.startsWith('video/')) return <Film size={14} className="text-purple-400" />
  if (contentType.startsWith('text/')) return <FileText size={14} className="text-yellow-400" />
  return <File size={14} className="text-neutral-400" />
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

export default function StoragePage() {
  const { projectId } = useParams<{ projectId: string }>()
  const { token } = useAuthStore()
  const [buckets, setBuckets] = useState<Bucket[]>([])
  const [selected, setSelected] = useState<Bucket | null>(null)
  const [objects, setObjects] = useState<StorageObject[]>([])
  const [loading, setLoading] = useState(false)
  const [newBucket, setNewBucket] = useState('')
  const [creating, setCreating] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const headers = { Authorization: `Bearer ${token}` }
  const base = `${API_URL}/v1/projects/${projectId}/storage`

  useEffect(() => { fetchBuckets() }, [projectId])

  async function fetchBuckets() {
    const res = await fetch(`${base}/buckets`, { headers })
    if (res.ok) setBuckets(await res.json())
  }

  async function selectBucket(b: Bucket) {
    setSelected(b)
    setLoading(true)
    const res = await fetch(`${base}/list/${b.name}`, { headers })
    if (res.ok) setObjects(await res.json())
    setLoading(false)
  }

  async function createBucket() {
    if (!newBucket.trim()) return
    setCreating(true)
    const res = await fetch(`${base}/buckets`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newBucket.trim(), public: false }),
    })
    if (res.ok) {
      await fetchBuckets()
      setNewBucket('')
    }
    setCreating(false)
  }

  async function uploadFile(file: File) {
    if (!selected) return
    setUploading(true)
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${base}/object/${selected.name}/${file.name}`, {
      method: 'POST',
      headers,
      body: form,
    })
    if (res.ok) await selectBucket(selected)
    setUploading(false)
  }

  async function deleteObject(name: string) {
    if (!selected || !confirm(`Delete ${name}?`)) return
    await fetch(`${base}/object/${selected.name}/${name}`, { method: 'DELETE', headers })
    setObjects(prev => prev.filter(o => o.name !== name))
  }

  return (
    <div className="flex h-full">
      {/* Bucket sidebar */}
      <div className="w-56 border-r border-neutral-800 flex flex-col">
        <div className="p-4 border-b border-neutral-800">
          <h1 className="text-sm font-medium text-white flex items-center gap-2 mb-3">
            <HardDrive size={15} className="text-brand-400" /> Storage
          </h1>
          <div className="flex gap-2">
            <input
              className="input text-xs flex-1 py-1"
              placeholder="new-bucket"
              value={newBucket}
              onChange={e => setNewBucket(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && createBucket()}
            />
            <button className="btn-primary p-1.5" onClick={createBucket} disabled={creating}>
              <Plus size={13} />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {buckets.map(b => (
            <button
              key={b.id}
              className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm text-left transition-colors ${
                selected?.id === b.id
                  ? 'bg-brand-900/40 text-brand-300'
                  : 'text-neutral-400 hover:bg-neutral-800'
              }`}
              onClick={() => selectBucket(b)}
            >
              <FolderOpen size={14} />
              <span className="truncate">{b.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Object browser */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {selected ? (
          <>
            <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-800">
              <span className="text-sm font-medium text-white">{selected.name}</span>
              <div className="flex items-center gap-2">
                {uploading && <Loader2 size={14} className="animate-spin text-neutral-500" />}
                <input ref={fileRef} type="file" className="hidden" onChange={e => e.target.files?.[0] && uploadFile(e.target.files[0])} />
                <button className="btn-secondary text-xs" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  <Upload size={13} /> Upload
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto">
              {loading ? (
                <div className="p-8 text-center text-neutral-500 text-sm">Loading…</div>
              ) : objects.length === 0 ? (
                <div className="p-8 text-center text-neutral-500 text-sm">
                  Empty bucket. Upload a file to get started.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-neutral-800">
                      {['Name', 'Type', 'Size', 'Created', ''].map(h => (
                        <th key={h} className="px-5 py-3 text-left font-medium text-neutral-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {objects.map(obj => (
                      <tr key={obj.id} className="border-b border-neutral-800/50 hover:bg-neutral-900/40">
                        <td className="px-5 py-3 text-neutral-200 flex items-center gap-2">
                          {fileIcon(obj.content_type)} {obj.name}
                        </td>
                        <td className="px-5 py-3 text-neutral-500 font-mono">{obj.content_type}</td>
                        <td className="px-5 py-3 text-neutral-500">{formatBytes(obj.size)}</td>
                        <td className="px-5 py-3 text-neutral-500">{new Date(obj.created_at).toLocaleDateString()}</td>
                        <td className="px-5 py-3">
                          <button
                            onClick={() => deleteObject(obj.name)}
                            className="p-1.5 rounded hover:bg-red-900/30 text-neutral-600 hover:text-red-400"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-neutral-500 text-sm">
            Select a bucket to browse its contents
          </div>
        )}
      </div>
    </div>
  )
}
