'use client'
import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2, ShieldCheck, ShieldOff } from 'lucide-react'
import { adminApi, type Policy } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { EmptyState, ErrorBox, Field, Loading, PageHeader, Toggle } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { confirm } from '@/components/Confirm'
import { toast } from '@/lib/toast'

type Data = { tables: { name: string; rls_enabled: boolean }[]; policies: Policy[] }

const TEMPLATES: { label: string; command: string; roles: string[]; using?: string; check?: string }[] = [
  { label: 'Anyone can read', command: 'SELECT', roles: ['anon', 'authenticated'], using: 'true' },
  { label: 'Signed-in users can read', command: 'SELECT', roles: ['authenticated'], using: 'true' },
  { label: 'Users read their own rows', command: 'SELECT', roles: ['authenticated'], using: 'user_id = auth.uid()' },
  { label: 'Users insert their own rows', command: 'INSERT', roles: ['authenticated'], check: 'user_id = auth.uid()' },
  { label: 'Users update their own rows', command: 'UPDATE', roles: ['authenticated'], using: 'user_id = auth.uid()', check: 'user_id = auth.uid()' },
  { label: 'Users delete their own rows', command: 'DELETE', roles: ['authenticated'], using: 'user_id = auth.uid()' },
]

export default function PoliciesPage() {
  const { project } = useProject()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [creatingFor, setCreatingFor] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!project) return
    try { setData(await adminApi(project.id).policies()) } catch (e) { setError(e) }
  }, [project])
  useEffect(() => { load() }, [load])

  async function setRls(table: string, enabled: boolean) {
    try { await adminApi(project!.id).updateTable(table, { rls_enabled: enabled }); toast.success(`RLS ${enabled ? 'enabled' : 'disabled'} on ${table}`); load() }
    catch (e) { toast.error(e) }
  }

  async function drop(p: Policy) {
    const ok = await confirm({ title: `Drop policy?`, danger: true, confirmText: 'Drop policy', message: <><b>{p.name}</b> on <span className="code">{p.table_name}</span></> })
    if (!ok) return
    try { await adminApi(project!.id).dropPolicy(p.table_name, p.name); toast.success('Policy dropped'); load() } catch (e) { toast.error(e) }
  }

  if (!project) return null
  return (
    <>
      <PageHeader index="06. Authorization" title="Policies"
        description={<>Row level security policies are real Postgres policies. Use <span className="code">auth.uid()</span>, <span className="code">auth.role()</span> and <span className="code">auth.jwt()</span> to read the caller’s token.</>} />
      <div className="p-6 md:p-8 space-y-6">
        <ErrorBox error={error} />
        {!data ? <Loading /> : data.tables.length === 0 ? (
          <div className="border-2 border-black"><EmptyState icon={<ShieldCheck size={20} />} title="No tables">Create a table first, then add policies to control who can see and change its rows.</EmptyState></div>
        ) : data.tables.map((t, i) => {
          const policies = data.policies.filter(p => p.table_name === t.name)
          return (
            <section key={t.name} className="card">
              <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b-2 border-black">
                <span className="text-swiss-accent text-xs font-black">{String(i + 1).padStart(2, '0')}</span>
                <h2 className="font-mono font-bold text-lg">{t.name}</h2>
                {t.rls_enabled
                  ? <span className="badge-green">RLS enabled</span>
                  : <span className="badge-red">RLS disabled</span>}
                <div className="ml-auto flex items-center gap-3">
                  <label className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-label">RLS <Toggle checked={t.rls_enabled} onChange={v => setRls(t.name, v)} label={`RLS on ${t.name}`} /></label>
                  <button className="btn-primary btn-sm" onClick={() => setCreatingFor(t.name)}><Plus size={13} /> New policy</button>
                </div>
              </div>
              {!t.rls_enabled && (
                <p className="flex items-center gap-2 px-5 py-2 text-xs bg-swiss-muted border-b-2 border-black"><ShieldOff size={13} className="text-swiss-accent" /> Policies are ignored while RLS is disabled: the table is fully open to the anon key.</p>
              )}
              {policies.length === 0 ? (
                <p className="px-5 py-4 hint">{t.rls_enabled ? 'No policies: clients cannot read or write any rows (the service key bypasses RLS).' : 'No policies.'}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="data-table min-w-[720px]">
                    <thead><tr><th>Name</th><th>Command</th><th>Roles</th><th>Using</th><th>With check</th><th /></tr></thead>
                    <tbody>
                      {policies.map(p => (
                        <tr key={p.name}>
                          <td className="text-sm font-bold">{p.name}{!p.permissive && <span className="badge-amber ml-2">restrictive</span>}</td>
                          <td><span className="badge-solid">{p.command}</span></td>
                          <td className="font-mono text-xs">{p.roles.join(', ')}</td>
                          <td className="font-mono text-xs max-w-[260px] truncate" title={p.using_expression ?? ''}>{p.using_expression ?? '—'}</td>
                          <td className="font-mono text-xs max-w-[260px] truncate" title={p.check_expression ?? ''}>{p.check_expression ?? '—'}</td>
                          <td className="text-right"><button className="btn-icon btn-ghost" onClick={() => drop(p)} aria-label={`Drop ${p.name}`}><Trash2 size={13} /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )
        })}
      </div>
      <PolicyModal projectId={project.id} table={creatingFor} onClose={() => setCreatingFor(null)} onSaved={load} />
    </>
  )
}

function PolicyModal({ projectId, table, onClose, onSaved }: { projectId: string; table: string | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState('')
  const [command, setCommand] = useState('SELECT')
  const [roles, setRoles] = useState<string[]>(['authenticated'])
  const [permissive, setPermissive] = useState(true)
  const [using, setUsing] = useState('')
  const [check, setCheck] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (table) { setName(''); setCommand('SELECT'); setRoles(['authenticated']); setPermissive(true); setUsing(''); setCheck('') }
  }, [table])

  const needsUsing = command !== 'INSERT'
  const needsCheck = command === 'INSERT' || command === 'UPDATE' || command === 'ALL'

  function applyTemplate(i: number) {
    const t = TEMPLATES[i]
    setName(t.label); setCommand(t.command); setRoles(t.roles); setUsing(t.using ?? ''); setCheck(t.check ?? '')
  }

  const toggleRole = (r: string) => setRoles(rs => (rs.includes(r) ? rs.filter(x => x !== r) : [...rs, r]))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await adminApi(projectId).createPolicy({
        table: table!, name, command, roles: roles.length ? roles : ['public'], permissive,
        using: needsUsing && using.trim() ? using : null,
        check: needsCheck && check.trim() ? check : null,
      })
      toast.success('Policy created'); onSaved(); onClose()
    } catch (err) { toast.error(err) } finally { setBusy(false) }
  }

  return (
    <Modal open={!!table} onClose={onClose} size="lg" eyebrow={table ?? ''} title="New policy"
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" form="policy-form" disabled={busy || !name}>{busy ? 'Saving…' : 'Create policy'}</button>
      </>}>
      <form id="policy-form" onSubmit={submit} className="space-y-4">
        <div>
          <p className="label">Start from a template</p>
          <div className="flex flex-wrap gap-1.5">
            {TEMPLATES.map((t, i) => <button type="button" key={t.label} className="btn-secondary btn-sm" onClick={() => applyTemplate(i)}>{t.label}</button>)}
          </div>
        </div>
        <Field label="Policy name"><input className="input" required value={name} onChange={e => setName(e.target.value)} /></Field>
        <div className="grid md:grid-cols-2 gap-4">
          <Field label="Command">
            <div className="flex border-2 border-black">
              {['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'ALL'].map(c => (
                <button type="button" key={c} onClick={() => setCommand(c)}
                  className={`flex-1 h-9 text-[11px] font-bold uppercase tracking-label border-r-2 last:border-r-0 border-black ${command === c ? 'bg-black text-white' : 'hover:bg-swiss-muted'}`}>{c}</button>
              ))}
            </div>
          </Field>
          <Field label="Applies to">
            <div className="flex gap-4 h-10 items-center">
              {['anon', 'authenticated'].map(r => (
                <label key={r} className="flex items-center gap-2 text-sm font-mono"><input type="checkbox" className="checkbox" checked={roles.includes(r)} onChange={() => toggleRole(r)} />{r}</label>
              ))}
              {roles.length === 0 && <span className="hint">everyone</span>}
            </div>
          </Field>
        </div>
        {needsUsing && (
          <Field label="Using" hint="Which existing rows are visible / affected. Boolean SQL expression.">
            <textarea className="input h-20 py-2 font-mono text-xs" value={using} onChange={e => setUsing(e.target.value)} placeholder="user_id = auth.uid()" />
          </Field>
        )}
        {needsCheck && (
          <Field label="With check" hint="Rows being written must satisfy this expression.">
            <textarea className="input h-20 py-2 font-mono text-xs" value={check} onChange={e => setCheck(e.target.value)} placeholder="user_id = auth.uid()" />
          </Field>
        )}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="checkbox" checked={!permissive} onChange={e => setPermissive(!e.target.checked)} />
          Restrictive <span className="hint">(must pass in addition to the permissive policies)</span></label>
      </form>
    </Modal>
  )
}
