'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowUpRight, KeyRound, LogOut, Plus } from 'lucide-react'
import { platformAuth, projectsApi, type Project } from '@/lib/api'
import { useAuthStore } from '@/lib/authStore'
import { toast } from '@/lib/toast'
import { formatDate } from '@/lib/format'
import { EmptyState, ErrorBox, Field, Loading, Logo } from '@/components/ui'
import { Modal } from '@/components/Modal'

export default function ProjectsPage() {
  const router = useRouter()
  const { user, logout } = useAuthStore()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [showAccount, setShowAccount] = useState(false)

  useEffect(() => {
    projectsApi.list().then(setProjects).catch(setError)
  }, [])

  async function signOut() {
    await logout()
    router.push('/login')
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex items-center justify-between h-16 px-6 md:px-10 border-b-4 border-black">
        <div className="flex items-center gap-3">
          <Logo />
          <span className="text-sm font-black uppercase tracking-[0.12em]">Lightbase</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-xs font-mono mr-2">{user?.email}</span>
          {user?.role === 'admin' && <span className="badge-solid mr-2">Admin</span>}
          <button className="btn-ghost btn-sm" onClick={() => setShowAccount(true)}><KeyRound size={12} /> Account</button>
          <button className="btn-secondary btn-sm" onClick={signOut}><LogOut size={12} /> Sign out</button>
        </div>
      </header>

      <section className="grid lg:grid-cols-12 border-b-4 border-black">
        <div className="lg:col-span-8 p-6 md:p-10 swiss-grid-pattern">
          <p className="eyebrow mb-3">01. Workspace</p>
          <h1 className="text-6xl md:text-8xl font-black uppercase tracking-tighter leading-[0.85]">Projects</h1>
        </div>
        <div className="lg:col-span-4 p-6 md:p-10 flex flex-col justify-end gap-4 border-t-4 lg:border-t-0 lg:border-l-4 border-black bg-swiss-muted">
          <p className="text-sm">Every project receives its own Postgres schema, API keys, auth users, storage buckets and realtime channel.</p>
          <button className="btn-primary h-12 justify-between group" onClick={() => setShowCreate(true)}>
            <span>New project</span>
            <Plus size={18} className="transition-transform duration-200 group-hover:rotate-90" />
          </button>
        </div>
      </section>

      <main className="flex-1 p-6 md:p-10">
        <ErrorBox error={error} />
        {!projects && !error && <Loading label="Loading projects" />}
        {projects && projects.length === 0 && (
          <div className="card">
            <EmptyState title="No projects yet" action={<button className="btn-primary" onClick={() => setShowCreate(true)}><Plus size={14} /> Create your first project</button>}>
              A project is a complete backend: a database with a REST API, authentication, file storage and realtime.
            </EmptyState>
          </div>
        )}
        {projects && projects.length > 0 && (
          <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 border-l-2 border-t-2 border-black">
            {projects.map((p, i) => (
              <li key={p.id} className="border-r-2 border-b-2 border-black">
                <Link href={`/projects/${p.id}`} className="group flex flex-col h-full p-6 bg-white hover:bg-black hover:text-white transition-colors duration-150">
                  <div className="flex items-start justify-between">
                    <span className="text-[11px] font-bold text-swiss-accent">{String(i + 1).padStart(2, '0')}.</span>
                    <ArrowUpRight size={20} className="-rotate-45 group-hover:rotate-0 group-hover:text-swiss-accent transition-transform duration-200" />
                  </div>
                  <h2 className="mt-8 text-2xl font-black uppercase tracking-tight break-words">{p.name}</h2>
                  <p className="mt-1 font-mono text-[11px] opacity-60 truncate">{p.id}</p>
                  <dl className="mt-6 grid grid-cols-2 gap-2 text-xs">
                    <div><dt className="text-[10px] font-bold uppercase tracking-label opacity-60">Users</dt><dd className="font-bold">{p.user_count ?? 0}</dd></div>
                    <div><dt className="text-[10px] font-bold uppercase tracking-label opacity-60">Created</dt><dd className="font-bold">{formatDate(p.created_at)}</dd></div>
                  </dl>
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
    <Modal open={open} onClose={onClose} eyebrow="02. Provision" title="New project"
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
    <Modal open={open} onClose={onClose} size="sm" eyebrow="Account" title="Change password"
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy || next.length < 8 || !current}>Update</button>
      </>}>
      <div className="space-y-4">
        <Field label="Current password"><input type="password" className="input" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="New password" hint="At least 8 characters."><input type="password" className="input" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" /></Field>
        <ErrorBox error={error} />
        <div className="border-t-2 border-black pt-4">
          <p className="text-sm font-bold">Sessions</p>
          <p className="hint mb-2">Sign out of the dashboard on every browser and device, including this one.</p>
          <button type="button" className="btn-secondary btn-sm" onClick={onSignOutEverywhere}><LogOut size={12} /> Sign out everywhere</button>
        </div>
      </div>
    </Modal>
  )
}
