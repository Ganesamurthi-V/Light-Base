'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { projectsApi, type Project } from '@/lib/api'
import { useAuthStore } from '@/lib/authStore'
import { Plus, Database, Trash2, ExternalLink } from 'lucide-react'

export default function ProjectsPage() {
  const router = useRouter()
  const { user, loading: authLoading, loadFromStorage, logout } = useAuthStore()
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [showCreate, setShowCreate] = useState(false)

  useEffect(() => { loadFromStorage() }, [])

  useEffect(() => {
    if (!authLoading && !user) router.push('/login')
    if (user) fetchProjects()
  }, [user, authLoading])

  async function fetchProjects() {
    try {
      setProjects(await projectsApi.list())
    } finally {
      setLoading(false)
    }
  }

  async function createProject() {
    if (!newName.trim()) return
    setCreating(true)
    try {
      const p = await projectsApi.create(newName.trim())
      setProjects(prev => [p, ...prev])
      setNewName('')
      setShowCreate(false)
    } finally {
      setCreating(false)
    }
  }

  async function deleteProject(id: string) {
    if (!confirm('Delete this project and all its data? This cannot be undone.')) return
    await projectsApi.delete(id)
    setProjects(prev => prev.filter(p => p.id !== id))
  }

  if (authLoading || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-950">
        <div className="text-neutral-500 text-sm">Loading…</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-neutral-950">
      {/* Header */}
      <header className="border-b border-neutral-800 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-md bg-brand-600 flex items-center justify-center text-white font-bold text-sm">S</div>
          <span className="font-semibold text-white">Supabase Lite</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-sm text-neutral-400">{user?.email}</span>
          <button className="btn-secondary text-xs" onClick={logout}>Sign out</button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-10">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-semibold text-white">Projects</h1>
            <p className="text-sm text-neutral-400 mt-1">Each project gets its own database, auth, storage, and API.</p>
          </div>
          <button className="btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={16} /> New project
          </button>
        </div>

        {/* Create form */}
        {showCreate && (
          <div className="card p-5 mb-6">
            <h2 className="text-sm font-medium text-white mb-3">Create new project</h2>
            <div className="flex gap-3">
              <input
                className="input flex-1"
                placeholder="my-app"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && createProject()}
                autoFocus
              />
              <button className="btn-primary" onClick={createProject} disabled={creating}>
                {creating ? 'Creating…' : 'Create'}
              </button>
              <button className="btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            </div>
          </div>
        )}

        {/* Projects grid */}
        {projects.length === 0 ? (
          <div className="card p-12 text-center">
            <Database size={32} className="mx-auto text-neutral-600 mb-3" />
            <p className="text-neutral-400 text-sm">No projects yet. Create your first one.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map(p => (
              <div
                key={p.id}
                className="card p-5 hover:border-neutral-700 transition-colors group cursor-pointer"
                onClick={() => router.push(`/projects/${p.id}/editor`)}
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="w-9 h-9 rounded-lg bg-brand-900/60 border border-brand-800 flex items-center justify-center">
                    <Database size={18} className="text-brand-400" />
                  </div>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      className="p-1.5 rounded hover:bg-neutral-800 text-neutral-500 hover:text-neutral-200"
                      onClick={e => { e.stopPropagation(); router.push(`/projects/${p.id}/editor`) }}
                      title="Open project"
                    >
                      <ExternalLink size={14} />
                    </button>
                    <button
                      className="p-1.5 rounded hover:bg-red-900/30 text-neutral-500 hover:text-red-400"
                      onClick={e => { e.stopPropagation(); deleteProject(p.id) }}
                      title="Delete project"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                <h3 className="font-medium text-white text-sm mb-1">{p.name}</h3>
                <p className="text-xs text-neutral-500">
                  Created {new Date(p.created_at).toLocaleDateString()}
                </p>
                <div className="mt-3 pt-3 border-t border-neutral-800">
                  <span className="badge-green text-[10px]">● Active</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  )
}
