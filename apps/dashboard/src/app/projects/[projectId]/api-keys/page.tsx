'use client'
import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2, RotateCcw, AlertTriangle } from 'lucide-react'
import { adminApi, projectsApi, type ApiKeyRow } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { CopyField, ErrorBox, Field, Loading, PageHeader, Section } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { confirm } from '@/components/Confirm'
import { toast } from '@/lib/toast'
import { formatDate, timeAgo } from '@/lib/format'

export default function ApiKeysPage() {
  const { project, reload } = useProject()
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!project) return
    try { setKeys(await adminApi(project.id).apiKeys()) } catch (e) { setError(e) }
  }, [project])
  useEffect(() => { load() }, [load])

  async function rotate() {
    const ok = await confirm({ title: 'Rotate project keys?', danger: true, confirmText: 'Rotate keys',
      message: 'New anon and service keys are generated. Apps using the current keys stop working until you update them. Custom keys are not affected.' })
    if (!ok) return
    try { await projectsApi.rotateKeys(project!.id); await reload(); toast.success('Keys rotated') } catch (e) { toast.error(e) }
  }

  async function revoke(k: ApiKeyRow) {
    if (!await confirm({ title: `Revoke ${k.name}?`, danger: true, confirmText: 'Revoke', message: 'Requests using this key fail immediately.' })) return
    try { await adminApi(project!.id).revokeApiKey(k.id); toast.success('Key revoked'); load() } catch (e) { toast.error(e) }
  }

  if (!project) return null
  return (
    <>
      <PageHeader index="10. Credentials" title="API Keys" description="Keys identify your project. Without a user token the anon key acts as the anon role; the service key bypasses row level security." />
      <div className="p-6 md:p-8 space-y-8 max-w-5xl">
        <Section index="A." title="Project keys" actions={<button className="btn-secondary btn-sm" onClick={rotate}><RotateCcw size={13} /> Rotate</button>}>
          <div className="space-y-5">
            <div>
              <div className="flex items-center gap-2 mb-1"><p className="label !mb-0">anon</p><span className="badge-green">public</span></div>
              <CopyField value={project.anon_key} />
              <p className="hint mt-1">Safe to use in browsers and mobile apps when RLS is enabled on your tables.</p>
            </div>
            <div>
              <div className="flex items-center gap-2 mb-1"><p className="label !mb-0">service_role</p><span className="badge-red">secret</span></div>
              <CopyField value={project.service_role_key} secret />
              <p className="hint mt-1 flex items-center gap-1"><AlertTriangle size={12} className="text-warn" /> Bypasses RLS and can manage users. Only use it on a server; never ship it to a client.</p>
            </div>
          </div>
        </Section>

        <Section index="B." title="Custom keys" description="Named keys you can revoke one at a time, e.g. one per service or environment."
          actions={<button className="btn-primary btn-sm" onClick={() => setCreating(true)}><Plus size={13} /> New key</button>}>
          <ErrorBox error={error} />
          {!keys ? <Loading /> : keys.length === 0 ? <p className="hint">No custom keys.</p> : (
            <div className="border border-line overflow-x-auto -m-px">
              <table className="data-table">
                <thead><tr><th>Name</th><th>Key</th><th>Role</th><th>Last used</th><th>Created</th><th /></tr></thead>
                <tbody>
                  {keys.map(k => (
                    <tr key={k.id}>
                      <td className="font-medium text-sm">{k.name}</td>
                      <td className="font-mono text-xs">{k.key_prefix}…</td>
                      <td>{k.role === 'service_role' ? <span className="badge-red">service_role</span> : <span className="badge-green">anon</span>}</td>
                      <td className="text-xs">{timeAgo(k.last_used_at)}</td>
                      <td className="text-xs">{formatDate(k.created_at)}</td>
                      <td className="text-right"><button className="btn-icon btn-ghost" onClick={() => revoke(k)} aria-label={`Revoke ${k.name}`}><Trash2 size={13} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
      <CreateKeyModal open={creating} projectId={project.id} onClose={() => setCreating(false)} onCreated={k => { setCreated(k); load() }} />
      <Modal open={!!created} onClose={() => setCreated(null)} eyebrow="Copy it now" title="Your new key"
        footer={<button className="btn-primary" onClick={() => setCreated(null)}>Done</button>}>
        <p className="text-sm mb-3">This is the only time the full key is shown. Only its hash is stored.</p>
        {created && <CopyField value={created} />}
      </Modal>
    </>
  )
}

function CreateKeyModal({ open, projectId, onClose, onCreated }: { open: boolean; projectId: string; onClose: () => void; onCreated: (key: string) => void }) {
  const [name, setName] = useState('')
  const [role, setRole] = useState<'anon' | 'service_role'>('anon')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setName(''); setRole('anon') } }, [open])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try { const r = await adminApi(projectId).createApiKey(name, role); onClose(); onCreated(r.key) } catch (err) { toast.error(err) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} size="sm" title="New key"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" form="key-form" disabled={busy || !name}>Create</button></>}>
      <form id="key-form" onSubmit={submit} className="space-y-4">
        <Field label="Name"><input className="input" required value={name} onChange={e => setName(e.target.value)} placeholder="mobile-app" /></Field>
        <Field label="Role">
          <div className="grid grid-cols-2 rounded-md border border-line-strong bg-surface-2 overflow-hidden">
            {(['anon', 'service_role'] as const).map(r => (
              <button type="button" key={r} onClick={() => setRole(r)} className={`h-10 font-mono text-xs border-r last:border-r-0 border-line ${role === r ? 'bg-surface-3 text-fg' : 'hover:bg-surface-2'}`}>{r}</button>
            ))}
          </div>
        </Field>
      </form>
    </Modal>
  )
}
