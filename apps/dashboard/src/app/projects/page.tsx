'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Database, LogOut, Plus, Search, Users } from 'lucide-react'
import { platformAuth, projectsApi, type Project } from '@/lib/api'
import { useAuthStore } from '@/lib/authStore'
import { toast } from '@/lib/toast'
import { formatDate } from '@/lib/format'
import { EmptyState, ErrorBox, Field, Loading } from '@/components/ui'
import { TopBar } from '@/components/TopBar'
import { Modal } from '@/components/Modal'

export default function ProjectsPage() {
  const router = useRouter()
  const { logout } = useAuthStore()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [showAccount, setShowAccount] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => {
    projectsApi.list().then(setProjects).catch(setError)
  }, [])

  const visible = projects?.filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase())) ?? null

  return (
    <div className="min-h-screen flex flex-col">
      <TopBar onAccount={() => setShowAccount(true)} />

      <main className="flex-1 w-full max-w-7xl mx-auto px-6 lg:px-10 py-10">
        <h1 className="page-title mb-6">Projects</h1>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-6">
          <div className="relative w-full sm:w-72">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" />
            <input className="input h-8 pl-8" placeholder="Search for a project" value={search}
              onChange={e => setSearch(e.target.value)} aria-label="Search projects" />
          </div>
          <button className="btn-primary sm:ml-auto" onClick={() => setShowCreate(true)}><Plus size={14} /> New project</button>
        </div>

        <ErrorBox error={error} />
        {!projects && !error && <Loading label="Loading projects" />}
        {projects && projects.length === 0 && (
          <div className="card">
            <EmptyState icon={<Database size={18} />} title="No projects yet"
              action={<button className="btn-primary" onClick={() => setShowCreate(true)}><Plus size={14} /> Create your first project</button>}>
              A project is a complete backend: a Postgres database with a REST API, authentication, file storage and realtime.
            </EmptyState>
          </div>
        )}
        {visible && projects!.length > 0 && visible.length === 0 && (
          <p className="text-sm text-dim">No projects match “{search}”.</p>
        )}
        {visible && visible.length > 0 && (
          <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visible.map(p => (
              <li key={p.id}>
                <Link href={`/projects/${p.id}`}
                  className="group flex flex-col h-[148px] rounded-md border border-line bg-surface p-5 hover:bg-surface-2 hover:border-line-strong transition-colors duration-150">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-sm text-fg truncate">{p.name}</h2>
                      <p className="mt-0.5 font-mono text-xs text-dim truncate">{p.db_schema}</p>
                    </div>
                    <ChevronRight size={16} className="shrink-0 text-dim group-hover:text-fg group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <div className="mt-auto flex items-center gap-2 text-xs text-dim">
                    <span className="badge-green"><span className="h-1.5 w-1.5 rounded-full bg-brand" />Active</span>
                    <span className="flex items-center gap-1"><Users size={12} />{p.user_count ?? 0} {(p.user_count ?? 0) === 1 ? 'user' : 'users'}</span>
                    <span className="ml-auto">{formatDate(p.created_at)}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>

      <CreateProjectModal open={showCreate} onClose={() => setShowCreate(false)} onCreated={p => router.push(`/projects/${p.id}`)} />
      <AccountModal open={showAccount} onClose={() => setShowAccount(false)}
        onSignOutEverywhere={async () => { await logout('global'); router.push('/login') }} />
    </div>
  )
}

function CreateProjectModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (p: Project) => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function create(e?: React.FormEvent) {
    e?.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    setError(null)
    try {
      const p = await projectsApi.create(name.trim())
      toast.success(`Project "${p.name}" created`)
      onCreated(p)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New project"
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" onClick={() => create()} disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create project'}</button>
      </>}>
      <form onSubmit={create} className="space-y-4">
        <Field label="Project name" hint="You can rename it later.">
          <input className="input" placeholder="my-app" value={name} onChange={e => setName(e.target.value)} maxLength={60} />
        </Field>
        <ErrorBox error={error} />
      </form>
    </Modal>
  )
}

function AccountModal({ open, onClose, onSignOutEverywhere }: { open: boolean; onClose: () => void; onSignOutEverywhere: () => Promise<void> }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await platformAuth.changePassword(current, next)
      toast.success('Password updated. Other devices were signed out.')
      setCurrent(''); setNext('')
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} size="sm" title="Change password"
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy || next.length < 8 || !current}>Update</button>
      </>}>
      <div className="space-y-4">
        <Field label="Current password"><input type="password" className="input" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="New password" hint="At least 8 characters."><input type="password" className="input" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" /></Field>
        <ErrorBox error={error} />
        <div className="border-t border-line pt-4">
          <p className="text-sm font-medium">Sessions</p>
          <p className="hint mb-2">Sign out of the dashboard on every browser and device, including this one.</p>
          <button type="button" className="btn-secondary btn-sm" onClick={onSignOutEverywhere}><LogOut size={12} /> Sign out everywhere</button>
        </div>
      </div>
    </Modal>
  )
}
