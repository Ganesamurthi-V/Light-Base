'use client'
import { useEffect, useState } from 'react'
import { adminApi, type Column, type Table } from '@/lib/api'
import { Modal } from '@/components/Modal'
import { Field } from '@/components/ui'
import { toast } from '@/lib/toast'
import { COLUMN_TYPES, DEFAULT_SUGGESTIONS } from './types'

/** Add a column (column = null) or alter an existing one. */
export function ColumnModal({ projectId, table, column, tables, open, onClose, onSaved }: {
  projectId: string; table: string; column: Column | null; tables: Table[]; open: boolean; onClose: () => void; onSaved: () => void
}) {
  const [name, setName] = useState('')
  const [type, setType] = useState('text')
  const [nullable, setNullable] = useState(true)
  const [unique, setUnique] = useState(false)
  const [def, setDef] = useState('')
  const [fk, setFk] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(column?.name ?? '')
    setType(column?.udt_name ?? 'text')
    setNullable(column?.nullable ?? true)
    setUnique(column?.is_unique ?? false)
    setDef(column?.default_value ?? '')
    setFk('')
  }, [open, column])

  const fkOptions = tables.flatMap(t => t.columns.filter(c => c.is_primary_key || c.is_unique).map(c => `${t.name}.${c.name}`))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const api = adminApi(projectId)
      if (column) {
        const patch: Record<string, unknown> = {}
        if (name !== column.name) patch.name = name
        if (type !== column.udt_name) patch.type = type
        if (nullable !== column.nullable) patch.nullable = nullable
        if ((def || null) !== (column.default_value || null)) patch.default = def || null
        if (Object.keys(patch).length) await api.alterColumn(table, column.name, patch)
        toast.success('Column updated')
      } else {
        const [rt, rc] = fk ? fk.split('.') : []
        await api.addColumn(table, {
          name, type, nullable, unique, default: def || null,
          references: fk ? { table: rt, column: rc, on_delete: 'CASCADE' } : null,
        })
        toast.success(`Column ${name} added`)
      }
      onSaved()
      onClose()
    } catch (err) {
      toast.error(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} eyebrow={table} title={column ? `Edit column` : 'Add column'}
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" form="column-form" disabled={busy || !name}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <form id="column-form" onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Name"><input className="input font-mono" value={name} onChange={e => setName(e.target.value)} required /></Field>
          <Field label="Type" hint={column ? 'Changing type casts existing data with USING col::type.' : undefined}>
            <input className="input font-mono" list="sl-col-types-2" value={type} onChange={e => setType(e.target.value)} required />
            <datalist id="sl-col-types-2">{COLUMN_TYPES.map(t => <option key={t} value={t} />)}</datalist>
          </Field>
        </div>
        <Field label="Default value" hint="A SQL expression, e.g. now() or 'draft'">
          <input className="input font-mono" list="sl-def-col" value={def} onChange={e => setDef(e.target.value)} placeholder="NULL" />
          <datalist id="sl-def-col">{(DEFAULT_SUGGESTIONS[type] ?? []).map(d => <option key={d} value={d} />)}</datalist>
        </Field>
        {!column && (
          <Field label="Foreign key">
            <select className="input font-mono" value={fk} onChange={e => setFk(e.target.value)}>
              <option value="">— none —</option>
              {fkOptions.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </Field>
        )}
        <div className="flex gap-6">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="checkbox" checked={nullable} onChange={e => setNullable(e.target.checked)} /> Nullable</label>
          {!column && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="checkbox" checked={unique} onChange={e => setUnique(e.target.checked)} /> Unique</label>}
        </div>
      </form>
    </Modal>
  )
}
