'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { RotateCcw, Trash2 } from 'lucide-react'
import { adminApi, projectsApi, type DatabaseInfo } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { CopyField, ErrorBox, Field, Loading, PageHeader, Section } from '@/components/ui'
import { confirm } from '@/components/Confirm'
import { toast } from '@/lib/toast'
import { formatDate } from '@/lib/format'

export default function SettingsPage() {
  const { project, reload } = useProject()
  const router = useRouter()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [db, setDb] = useState<DatabaseInfo | null>(null)
  const [dbError, setDbError] = useState<unknown>(null)

  useEffect(() => { if (project) setName(project.name) }, [project])
  useEffect(() => { if (project) adminApi(project.id).database().then(setDb).catch(setDbError) }, [project])

  if (!project) return null

  async function saveName(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try { await projectsApi.update(project!.id, { name }); await reload(); toast.success('Project renamed') } catch (err) { toast.error(err) } finally { setBusy(false) }
  }

  async function resetPassword() {
    const ok = await confirm({ title: 'Reset database password?', danger: true, confirmText: 'Reset password',
      message: 'Direct Postgres connections using the current password stop working. The REST API is not affected.' })
    if (!ok) return
    try { setDb(await adminApi(project!.id).resetDbPassword()); toast.success('Password reset') } catch (e) { toast.error(e) }
  }

  async function remove() {
    const ok = await confirm({
      title: `Delete ${project!.name}?`, danger: true, confirmText: 'Delete project', typeToConfirm: project!.name,
      message: 'The database schema, every table, user, file and key of this project are destroyed. This cannot be undone.',
    })
    if (!ok) return
    try { await projectsApi.delete(project!.id); toast.success('Project deleted'); router.replace('/projects') } catch (e) { toast.error(e) }
  }

  return (
    <>
      <PageHeader index="11. Configuration" title="Settings" />
      <div className="p-6 md:p-8 space-y-8 max-w-4xl">
        <Section index="A." title="General">
          <form onSubmit={saveName} className="space-y-4">
            <Field label="Project name">
              <div className="flex gap-2">
                <input className="input" required maxLength={100} value={name} onChange={e => setName(e.target.value)} />
                <button className="btn-primary shrink-0" disabled={busy || name === project.name}>Save</button>
              </div>
            </Field>
            <div className="grid md:grid-cols-2 gap-4">
              <div><p className="label">Project ID</p><CopyField value={project.id} /></div>
              <div><p className="label">Created</p><p className="h-8 flex items-center text-sm">{formatDate(project.created_at, true)}</p></div>
            </div>
          </form>
        </Section>

        <Section index="B." title="Database" description="Connect with psql, an ORM or a migration tool. This login owns the project schema and can only see this project."
          actions={<button className="btn-secondary btn-sm" onClick={resetPassword}><RotateCcw size={13} /> Reset password</button>}>
          <ErrorBox error={dbError} />
          {!db && !dbError ? <Loading /> : db && (
            <div className="space-y-4">
              <div className="grid md:grid-cols-2 gap-4">
                <div><p className="label">Host</p><CopyField value={db.host} /></div>
                <div><p className="label">Port</p><CopyField value={String(db.port)} /></div>
                <div><p className="label">Database</p><CopyField value={db.database} /></div>
                <div><p className="label">Schema</p><CopyField value={db.schema} /></div>
                <div><p className="label">User</p><CopyField value={db.user} /></div>
                <div><p className="label">Password</p><CopyField value={db.password} secret /></div>
              </div>
              <div><p className="label">Connection string</p><CopyField value={db.connection_string} secret /></div>
            </div>
          )}
        </Section>

        <section className="border-4 border-swiss-accent">
          <div className="px-5 py-4 border-b-2 border-swiss-accent swiss-diagonal">
            <h2 className="text-sm font-black uppercase tracking-[0.06em] text-swiss-accent-dark">C. Danger zone</h2>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <p className="font-bold">Delete this project</p>
              <p className="hint">Drops the schema, database roles, auth users, storage files and API keys.</p>
            </div>
            <button className="btn-danger" onClick={remove}><Trash2 size={14} /> Delete project</button>
          </div>
        </section>
      </div>
    </>
  )
}
