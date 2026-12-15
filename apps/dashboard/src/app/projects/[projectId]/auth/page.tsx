'use client'
import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { Plus, Search, Pencil, Trash2, Users, RefreshCw, ChevronLeft, ChevronRight, Ban } from 'lucide-react'
import { authAdminApi, projectsApi, type AuthSettings, type AuthUser } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { CopyField, EmptyState, ErrorBox, Field, Loading, PageHeader, Section, Toggle } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { confirm } from '@/components/Confirm'
import { toast } from '@/lib/toast'
import { formatDate, timeAgo } from '@/lib/format'
import { API_URL } from '@/lib/api'

const PAGE = 50

export default function AuthPage() {
  const [tab, setTab] = useState<'users' | 'settings'>('users')
  return (
    <>
      <PageHeader index="04. Authentication" title="Auth"
        description="End users of your app. Passwords are bcrypt-hashed; sessions use short-lived JWTs with rotating refresh tokens." />
      <div className="flex px-6 md:px-8 border-b-2 border-black">
        <button className={tab === 'users' ? 'tab-active' : 'tab'} onClick={() => setTab('users')}>Users</button>
        <button className={tab === 'settings' ? 'tab-active' : 'tab'} onClick={() => setTab('settings')}>Settings</button>
      </div>
      <div className="p-6 md:p-8">{tab === 'users' ? <UsersTab /> : <SettingsTab />}</div>
    </>
  )
}

function UsersTab() {
  const { project } = useProject()
  const [users, setUsers] = useState<AuthUser[] | null>(null)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [editing, setEditing] = useState<AuthUser | null | undefined>(undefined)

  const load = useCallback(async () => {
    if (!project) return
    try {
      const r = await authAdminApi(project.id).list({ limit: PAGE, offset: page * PAGE, search: query })
      setUsers(r.users); setTotal(r.total); setError(null)
    } catch (e) { setError(e) }
  }, [project, page, query])
  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setTimeout(() => { setPage(0); setQuery(search) }, 300); return () => clearTimeout(t) }, [search])

  async function remove(u: AuthUser) {
    const ok = await confirm({ title: 'Delete user?', danger: true, confirmText: 'Delete user', message: <>Delete <b>{u.email}</b> and sign them out everywhere. Rows they own in your tables are kept.</> })
    if (!ok) return
    try { await authAdminApi(project!.id).remove(u.id); toast.success('User deleted'); load() } catch (e) { toast.error(e) }
  }

  if (!project) return null
  const pages = Math.max(1, Math.ceil(total / PAGE))
  const banned = (u: AuthUser) => u.banned_until && new Date(u.banned_until) > new Date()

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-swiss-dim" />
          <input className="input pl-8" placeholder="Search by email or id" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search users" />
        </div>
        <button className="btn-secondary" onClick={load} aria-label="Refresh"><RefreshCw size={14} /></button>
        <button className="btn-primary ml-auto" onClick={() => setEditing(null)}><Plus size={14} /> Add user</button>
      </div>
      <ErrorBox error={error} />
      {!users ? <Loading /> : users.length === 0 && !query ? (
        <div className="border-2 border-black">
          <EmptyState icon={<Users size={20} />} title="No users yet"
            action={<button className="btn-primary" onClick={() => setEditing(null)}><Plus size={14} /> Add user</button>}>
            Users appear here when they sign up through your app with <span className="code">auth.signUp()</span>, or when you add them.
          </EmptyState>
        </div>
      ) : (
        <div className="border-2 border-black overflow-x-auto">
          <table className="data-table min-w-[760px]">
            <thead><tr><th>Email</th><th>Status</th><th>Role</th><th>Last sign in</th><th>Created</th><th /></tr></thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id}>
                  <td>
                    <p className="font-bold text-sm">{u.email}</p>
                    <p className="font-mono text-[10px] text-swiss-dim">{u.id}</p>
                  </td>
                  <td className="space-x-1 whitespace-nowrap">
                    {banned(u) ? <span className="badge-red">Banned</span>
                      : u.confirmed_at ? <span className="badge-green">Confirmed</span> : <span className="badge-amber">Unconfirmed</span>}
                  </td>
                  <td className="font-mono text-xs">{u.role}</td>
                  <td className="text-xs whitespace-nowrap">{timeAgo(u.last_sign_in_at)}</td>
                  <td className="text-xs whitespace-nowrap">{formatDate(u.created_at)}</td>
                  <td className="text-right whitespace-nowrap">
                    <button className="btn-icon btn-ghost" onClick={() => setEditing(u)} aria-label={`Edit ${u.email}`}><Pencil size={13} /></button>
                    <button className="btn-icon btn-ghost" onClick={() => remove(u)} aria-label={`Delete ${u.email}`}><Trash2 size={13} /></button>
                  </td>
                </tr>
              ))}
              {users.length === 0 && <tr><td colSpan={6} className="!py-8 text-center hint">No users match “{query}”.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {total > PAGE && (
        <div className="flex items-center justify-end gap-2 text-xs font-mono">
          <span>{total} users</span>
          <button className="btn-icon btn-secondary" disabled={page === 0} onClick={() => setPage(p => p - 1)} aria-label="Previous"><ChevronLeft size={14} /></button>
          <span>{page + 1} / {pages}</span>
          <button className="btn-icon btn-secondary" disabled={page + 1 >= pages} onClick={() => setPage(p => p + 1)} aria-label="Next"><ChevronRight size={14} /></button>
        </div>
      )}
      <UserModal projectId={project.id} user={editing ?? null} open={editing !== undefined} onClose={() => setEditing(undefined)} onSaved={load} />
    </div>
  )
}

function UserModal({ projectId, user, open, onClose, onSaved }: {
  projectId: string; user: AuthUser | null; open: boolean; onClose: () => void; onSaved: () => void
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmed, setConfirmed] = useState(true)
  const [role, setRole] = useState('authenticated')
  const [meta, setMeta] = useState('{}')
  const [appMeta, setAppMeta] = useState('{}')
  const [ban, setBan] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setEmail(user?.email ?? ''); setPassword(''); setConfirmed(user ? !!user.confirmed_at : true)
    setRole(user?.role ?? 'authenticated'); setBan('')
    setMeta(JSON.stringify(user?.user_metadata ?? {}, null, 2)); setAppMeta(JSON.stringify(user?.app_metadata ?? {}, null, 2))
  }, [open, user])

  const isBanned = user?.banned_until && new Date(user.banned_until) > new Date()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    let user_metadata: Record<string, unknown>, app_metadata: Record<string, unknown>
    try { user_metadata = JSON.parse(meta || '{}'); app_metadata = JSON.parse(appMeta || '{}') } catch { toast.error('Metadata must be valid JSON'); return }
    setBusy(true)
    try {
      const api = authAdminApi(projectId)
      if (user) {
        const body: Record<string, unknown> = { user_metadata, app_metadata }
        if (email !== user.email) body.email = email
        if (password) body.password = password
        if (role !== user.role) body.role = role
        if (confirmed && !user.confirmed_at) body.email_confirm = true
        if (ban) body.ban_duration = ban
        await api.update(user.id, body)
        toast.success('User updated')
      } else {
        await api.create({ email, password: password || undefined, email_confirm: confirmed, user_metadata })
        toast.success('User created')
      }
      onSaved(); onClose()
    } catch (err) { toast.error(err) } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} size="lg" eyebrow="Auth" title={user ? 'Edit user' : 'Add user'}
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" form="user-form" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <form id="user-form" onSubmit={submit} className="space-y-4">
        {user && (
          <div className="grid grid-cols-2 gap-4 text-xs border-2 border-black p-3 bg-swiss-muted">
            <div><p className="label">User ID</p><CopyField value={user.id} /></div>
            <div className="space-y-1"><p className="label">Activity</p>
              <p>Created {formatDate(user.created_at, true)}</p><p>Last sign in {timeAgo(user.last_sign_in_at)}</p>
              {isBanned && <p className="text-swiss-accent-dark font-bold">Banned until {formatDate(user.banned_until, true)}</p>}
            </div>
          </div>
        )}
        <div className="grid md:grid-cols-2 gap-4">
          <Field label="Email"><input className="input" type="email" required value={email} onChange={e => setEmail(e.target.value)} /></Field>
          <Field label={user ? 'New password' : 'Password'} hint={user ? 'Leave blank to keep the current password. Changing it signs the user out.' : 'Leave blank to let the user set one via password recovery.'}>
            <input className="input" type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />
          </Field>
        </div>
        <div className="grid md:grid-cols-2 gap-4">
          {user && <Field label="Role" hint="Value of the role claim. Postgres access uses the authenticated role."><input className="input font-mono" value={role} onChange={e => setRole(e.target.value)} /></Field>}
          {user && (
            <Field label="Ban">
              <select className="input" value={ban} onChange={e => setBan(e.target.value)}>
                <option value="">{isBanned ? 'Keep ban' : 'Not banned'}</option>
                {isBanned && <option value="none">Lift ban</option>}
                <option value="1 hour">Ban for 1 hour</option>
                <option value="24 hours">Ban for 24 hours</option>
                <option value="7 days">Ban for 7 days</option>
                <option value="100 years">Ban permanently</option>
              </select>
            </Field>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="checkbox" checked={confirmed} disabled={!!user?.confirmed_at} onChange={e => setConfirmed(e.target.checked)} />
          Email confirmed{user?.confirmed_at && <span className="hint">({formatDate(user.confirmed_at)})</span>}
        </label>
        <div className="grid md:grid-cols-2 gap-4">
          <Field label="User metadata" hint="Editable by the user via updateUser()">
            <textarea className="input h-28 py-2 font-mono text-xs" value={meta} onChange={e => setMeta(e.target.value)} />
          </Field>
          {user && (
            <Field label="App metadata" hint="Only editable with the service key; safe for authorization">
              <textarea className="input h-28 py-2 font-mono text-xs" value={appMeta} onChange={e => setAppMeta(e.target.value)} />
            </Field>
          )}
        </div>
        {ban && ban !== 'none' && <p className="flex items-center gap-2 text-xs text-swiss-accent-dark"><Ban size={13} /> Banning revokes all of the user’s sessions.</p>}
      </form>
    </Modal>
  )
}

function SettingsTab() {
  const { project, reload } = useProject()
  const [s, setS] = useState<AuthSettings | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!project) return
    setS({
      disable_signup: false, email_confirm_required: false, site_url: 'http://localhost:3000', jwt_expiry: 3600, password_min_length: 6,
      ...project.auth_settings,
    })
  }, [project])

  if (!project || !s) return null
  const set = (patch: Partial<AuthSettings>) => setS(v => ({ ...v!, ...patch }))

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try { await projectsApi.update(project!.id, { auth_settings: s! }); await reload(); toast.success('Auth settings saved') }
    catch (err) { toast.error(err) } finally { setBusy(false) }
  }

  const authBase = `${API_URL}/v1/projects/${project.id}/auth`
  return (
    <form onSubmit={save} className="grid lg:grid-cols-12 gap-8">
      <div className="lg:col-span-7 space-y-6">
        <Section index="A." title="Sign up">
          <div className="space-y-4">
            <Row title="Allow new users to sign up" desc="When off, only you can add users (from here or with the service key).">
              <Toggle checked={!s.disable_signup} onChange={v => set({ disable_signup: !v })} label="Allow sign up" />
            </Row>
            <Row title="Confirm email" desc="Users must click a link sent to their inbox before they can sign in.">
              <Toggle checked={s.email_confirm_required} onChange={v => set({ email_confirm_required: v })} label="Confirm email" />
            </Row>
            <Field label="Minimum password length">
              <input className="input w-32" type="number" min={6} max={72} value={s.password_min_length} onChange={e => set({ password_min_length: Number(e.target.value) })} />
            </Field>
          </div>
        </Section>
        <Section index="B." title="Sessions & redirects">
          <div className="space-y-4">
            <Field label="Site URL" hint="Where confirmation and password-recovery links send users, with the session in the URL hash. Redirects to other origins are refused.">
              <input className="input font-mono" type="url" required value={s.site_url} onChange={e => set({ site_url: e.target.value })} />
            </Field>
            <Field label="Access token lifetime (seconds)" hint="Refresh tokens last 30 days and rotate on every use.">
              <input className="input w-40" type="number" min={60} max={604800} value={s.jwt_expiry} onChange={e => set({ jwt_expiry: Number(e.target.value) })} />
            </Field>
          </div>
        </Section>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
      </div>
      <aside className="lg:col-span-5">
        <div className="card-muted swiss-diagonal p-5 space-y-4 lg:sticky lg:top-6">
          <p className="eyebrow">Endpoints</p>
          {[
            ['Sign up', 'POST /signup'],
            ['Sign in', 'POST /token?grant_type=password'],
            ['Refresh', 'POST /token?grant_type=refresh_token'],
            ['Current user', 'GET /user'],
            ['Recover', 'POST /recover'],
          ].map(([l, p]) => (
            <div key={l}><p className="text-[10px] font-bold uppercase tracking-label text-swiss-dim">{l}</p><p className="font-mono text-xs">{p}</p></div>
          ))}
          <div><p className="label">Base URL</p><CopyField value={authBase} /></div>
          <p className={clsx('hint')}>Emails are sent with Resend when <span className="code">RESEND_API_KEY</span> is set on the server; otherwise links are printed to the server log.</p>
        </div>
      </aside>
    </form>
  )
}

function Row({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div><p className="text-sm font-bold">{title}</p><p className="hint mt-0.5">{desc}</p></div>
      {children}
    </div>
  )
}
