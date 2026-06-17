'use client'
import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { projectsApi, type Project } from '@/lib/api'
import { Settings, Save, Trash2 } from 'lucide-react'

export default function SettingsPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const router = useRouter()
  const [project, setProject] = useState<Project | null>(null)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    projectsApi.get(projectId).then(p => {
      setProject(p)
      setName(p.name)
    })
  }, [projectId])

  async function save() {
    setSaving(true)
    try {
      const updated = await projectsApi.update(projectId, name)
      setProject(updated)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } finally {
      setSaving(false)
    }
  }

  async function deleteProject() {
    if (!confirm(`Delete project "${project?.name}"? This is permanent and cannot be undone.`)) return
    const confirmation = prompt(`Type the project name "${project?.name}" to confirm:`)
    if (confirmation !== project?.name) {
      alert('Name did not match — deletion cancelled.')
      return
    }
    setDeleting(true)
    try {
      await projectsApi.delete(projectId)
      router.push('/projects')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="p-6 max-w-2xl">
      <h1 className="text-lg font-semibold text-white flex items-center gap-2 mb-6">
        <Settings size={18} className="text-brand-400" /> Project Settings
      </h1>

      {/* General */}
      <div className="card p-5 mb-4">
        <h2 className="text-sm font-medium text-neutral-300 mb-4">General</h2>
        <div className="space-y-4">
          <div>
            <label className="label">Project name</label>
            <input
              className="input"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="my-project"
            />
          </div>
          <div>
            <label className="label">Project ID</label>
            <input className="input opacity-50 cursor-not-allowed" readOnly value={project?.id ?? ''} />
          </div>
          <div>
            <label className="label">Database schema</label>
            <input className="input opacity-50 cursor-not-allowed" readOnly value={project?.db_schema ?? 'public'} />
          </div>
        </div>
        <div className="mt-4 pt-4 border-t border-neutral-800 flex justify-end">
          <button className="btn-primary" onClick={save} disabled={saving || name === project?.name}>
            <Save size={14} />
            {saved ? 'Saved!' : saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>

      {/* Danger zone */}
      <div className="card p-5 border-red-900/50">
        <h2 className="text-sm font-medium text-red-400 mb-1">Danger Zone</h2>
        <p className="text-xs text-neutral-500 mb-4">
          Deleting this project will permanently remove all its data, users, storage objects, and configuration.
        </p>
        <button className="btn-danger" onClick={deleteProject} disabled={deleting}>
          <Trash2 size={14} />
          {deleting ? 'Deleting…' : 'Delete project'}
        </button>
      </div>
    </div>
  )
}
