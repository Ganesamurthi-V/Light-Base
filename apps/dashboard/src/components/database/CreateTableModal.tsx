'use client'
import { useState } from 'react'
import { Plus, Trash2, KeyRound } from 'lucide-react'
import { adminApi, type ColumnSpec, type Table } from '@/lib/api'
import { Modal } from '@/components/Modal'
import { Field, Toggle } from '@/components/ui'
import { toast } from '@/lib/toast'
import { COLUMN_TYPES, DEFAULT_SUGGESTIONS } from './types'

type Draft = ColumnSpec & { key: number; fk?: string }
let k = 0
const blank = (): Draft => ({ key: ++k, name: '', type: 'text', nullable: true, default: '', primary_key: false, unique: false })

const starter = (): Draft[] => [
  { key: ++k, name: 'id', type: 'int8', identity: true, primary_key: true, nullable: false },
  { key: ++k, name: 'created_at', type: 'timestamptz', nullable: false, default: 'now()' },
]

export function CreateTableModal({ projectId, tables, open, onClose, onCreated }: {
  projectId: string; tables: Table[]; open: boolean; onClose: () => void; onCreated: (name: string) => void
}) {
  const [name, setName] = useState('')
  const [comment, setComment] = useState('')
  const [rls, setRls] = useState(true)
  const [realtime, setRealtime] = useState(false)
  const [cols, setCols] = useState<Draft[]>(starter)
  const [busy, setBusy] = useState(false)

  const reset = () => { setName(''); setComment(''); setRls(true); setRealtime(false); setCols(starter()) }
  const set = (key: number, patch: Partial<Draft>) => setCols(cs => cs.map(c => (c.key === key ? { ...c, ...patch } : c)))

  const fkOptions = tables.flatMap(t => t.columns.filter(c => c.is_primary_key || c.is_unique).map(c => `${t.name}.${c.name}`))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const columns: ColumnSpec[] = cols.filter(c => c.name.trim()).map(({ key: _k, fk, ...c }) => {
        const [table, column] = fk ? fk.split('.') : []
        return {
          ...c,
          name: c.name.trim(),
          default: c.default ? c.default : null,
          references: fk ? { table, column, on_delete: 'CASCADE' } : null,
        }
      })
      const res = await adminApi(projectId).createTable({
        name: name.trim(), comment: comment.trim() || null, columns, enable_rls: rls, enable_realtime: realtime,
      })
      toast.success(`Table ${res.name} created`)
      onCreated(res.name)
      reset()
      onClose()
    } catch (err) {
      toast.error(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} size="xl" eyebrow="Table editor" title="New table"
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" form="create-table" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create table'}</button>
      </>}>
      <form id="create-table" onSubmit={submit} className="space-y-6">
        <div className="grid md:grid-cols-2 gap-4">
          <Field label="Name"><input className="input font-mono" value={name} onChange={e => setName(e.target.value)} placeholder="todos" required pattern="[A-Za-z_][A-Za-z0-9_]*" /></Field>
          <Field label="Description"><input className="input" value={comment} onChange={e => setComment(e.target.value)} placeholder="Optional" /></Field>
        </div>

        <div className="flex flex-wrap gap-6">
          <label className="flex items-center gap-3 text-sm"><Toggle checked={rls} onChange={setRls} label="Row level security" />
            <span><b className="uppercase text-xs tracking-label">Row level security</b><span className="block hint">Recommended. No rows are visible to clients until you add policies.</span></span>
          </label>
          <label className="flex items-center gap-3 text-sm"><Toggle checked={realtime} onChange={setRealtime} label="Realtime" />
            <span><b className="uppercase text-xs tracking-label">Realtime</b><span className="block hint">Broadcast inserts, updates and deletes.</span></span>
          </label>
        </div>

        <div>
          <p className="label">Columns</p>
          <div className="border-2 border-black overflow-x-auto">
            <table className="data-table min-w-[860px]">
              <thead><tr><th>Name</th><th>Type</th><th>Default</th><th>References</th><th title="Primary key">PK</th><th>Null</th><th>Unique</th><th /></tr></thead>
              <tbody>
                {cols.map(c => (
                  <tr key={c.key}>
                    <td><input className="input h-8 font-mono" value={c.name} onChange={e => set(c.key, { name: e.target.value })} placeholder="column_name" /></td>
                    <td>
                      <input className="input h-8 font-mono" list="lb-col-types" value={c.type} onChange={e => set(c.key, { type: e.target.value })} />
                    </td>
                    <td>
                      {c.identity
                        ? <span className="badge-gray">identity</span>
                        : <input className="input h-8 font-mono" list={`lb-def-${c.key}`} value={c.default ?? ''} onChange={e => set(c.key, { default: e.target.value })} placeholder="NULL" />}
                      <datalist id={`lb-def-${c.key}`}>{(DEFAULT_SUGGESTIONS[c.type] ?? []).map(d => <option key={d} value={d} />)}</datalist>
                    </td>
                    <td>
                      <select className="input h-8 font-mono" value={c.fk ?? ''} onChange={e => set(c.key, { fk: e.target.value || undefined })}>
                        <option value="">—</option>
                        {fkOptions.map(o => <option key={o} value={o}>{o}</option>)}
                      </select>
                    </td>
                    <td><input type="checkbox" className="checkbox" checked={!!c.primary_key} onChange={e => set(c.key, { primary_key: e.target.checked, nullable: e.target.checked ? false : c.nullable })} aria-label="Primary key" /></td>
                    <td><input type="checkbox" className="checkbox" checked={!!c.nullable} disabled={c.primary_key} onChange={e => set(c.key, { nullable: e.target.checked })} aria-label="Nullable" /></td>
                    <td><input type="checkbox" className="checkbox" checked={!!c.unique} disabled={c.primary_key} onChange={e => set(c.key, { unique: e.target.checked })} aria-label="Unique" /></td>
                    <td className="text-right">
                      <button type="button" className="btn-icon btn-ghost" onClick={() => setCols(cs => cs.filter(x => x.key !== c.key))} aria-label="Remove column"><Trash2 size={14} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <datalist id="lb-col-types">{COLUMN_TYPES.map(t => <option key={t} value={t} />)}</datalist>
          <div className="flex items-center gap-3 mt-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => setCols(cs => [...cs, blank()])}><Plus size={14} /> Add column</button>
            <span className="hint flex items-center gap-1"><KeyRound size={12} /> Tables need a primary key to edit rows from the dashboard.</span>
          </div>
        </div>
      </form>
    </Modal>
  )
}
