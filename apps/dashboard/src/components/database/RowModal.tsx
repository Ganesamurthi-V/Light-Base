'use client'
import { useEffect, useState } from 'react'
import { restApi, type Column } from '@/lib/api'
import { Modal } from '@/components/Modal'
import { toast } from '@/lib/toast'

type Cell = { value: string; mode: 'value' | 'null' | 'default' }

function initial(col: Column, row: Record<string, unknown> | null): Cell {
  if (!row) {
    if (col.default_value || col.is_identity) return { value: '', mode: 'default' }
    return { value: '', mode: col.nullable ? 'null' : 'value' }
  }
  const v = row[col.name]
  if (v === null || v === undefined) return { value: '', mode: 'null' }
  return { value: typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v), mode: 'value' }
}

const isLong = (c: Column) => /json|text|\[\]/.test(c.udt_name) || c.udt_name.startsWith('_')

export function matchFor(columns: Column[], row: Record<string, unknown>): URLSearchParams | null {
  const pk = columns.filter(c => c.is_primary_key)
  if (pk.length === 0) return null
  const p = new URLSearchParams()
  for (const c of pk) p.set(c.name, `eq.${row[c.name]}`)
  return p
}

/** Insert (row = null) or edit a row via the project REST API as service role. */
export function RowModal({ projectId, table, columns, row, open, onClose, onSaved }: {
  projectId: string; table: string; columns: Column[]; row: Record<string, unknown> | null
  open: boolean; onClose: () => void; onSaved: () => void
}) {
  const [cells, setCells] = useState<Record<string, Cell>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) setCells(Object.fromEntries(columns.map(c => [c.name, initial(c, row)])))
  }, [open, columns, row])

  const set = (name: string, patch: Partial<Cell>) => setCells(cs => ({ ...cs, [name]: { ...cs[name], ...patch } }))
  /** Typing sets a value; clearing an optional field falls back to DEFAULT (insert) or NULL. */
  const type = (c: Column, value: string) => {
    let mode: Cell['mode'] = 'value'
    if (value === '' && !row && (c.default_value || c.is_identity)) mode = 'default'
    else if (value === '' && c.nullable && !/^(text|varchar|bpchar)$/.test(c.udt_name)) mode = 'null'
    set(c.name, { value, mode })
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const body: Record<string, unknown> = {}
      for (const c of columns) {
        const cell = cells[c.name]
        if (!cell || cell.mode === 'default') continue
        const next = cell.mode === 'null' ? null : cell.value
        if (row) {
          const before = initial(c, row)
          if (before.mode === cell.mode && before.value === cell.value) continue
        }
        body[c.name] = next
      }
      const api = restApi(projectId)
      if (row) {
        const match = matchFor(columns, row)
        if (!match) throw new Error('This table has no primary key')
        if (Object.keys(body).length) await api.update(table, match, body)
        toast.success('Row updated')
      } else {
        await api.insert(table, body)
        toast.success('Row inserted')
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
    <Modal open={open} onClose={onClose} size="lg" eyebrow={table} title={row ? 'Edit row' : 'Insert row'}
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" form="row-form" disabled={busy}>{busy ? 'Saving…' : row ? 'Save' : 'Insert'}</button>
      </>}>
      <form id="row-form" onSubmit={submit} className="divide-y-2 divide-swiss-muted">
        {columns.map(c => {
          const cell = cells[c.name] ?? { value: '', mode: 'value' }
          return (
            <div key={c.name} className="grid md:grid-cols-[180px_1fr] gap-2 md:gap-4 py-3">
              <div>
                <p className="font-mono text-sm font-bold">{c.name}{c.is_primary_key && <span className="ml-1 text-swiss-accent">●</span>}</p>
                <p className="text-[11px] font-mono text-swiss-dim">{c.udt_name}{c.nullable ? '' : ' · required'}</p>
              </div>
              <div className="space-y-1.5">
                {c.udt_name === 'bool' ? (
                  <select className="input" value={cell.mode === 'value' ? cell.value : ''} onChange={e => type(c, e.target.value)}>
                    <option value="">—</option><option value="true">true</option><option value="false">false</option>
                  </select>
                ) : isLong(c) ? (
                  <textarea className="input h-auto min-h-[72px] py-2 font-mono text-xs" value={cell.mode === 'value' ? cell.value : ''}
                    onChange={e => type(c, e.target.value)} placeholder={cell.mode === 'value' ? '' : cell.mode.toUpperCase()} />
                ) : (
                  <input className="input font-mono" value={cell.mode === 'value' ? cell.value : ''}
                    onChange={e => type(c, e.target.value)} placeholder={cell.mode === 'value' ? '' : cell.mode.toUpperCase()} />
                )}
                <div className="flex gap-4 text-[11px] font-bold uppercase tracking-label text-swiss-dim">
                  {c.nullable && (
                    <label className="flex items-center gap-1.5"><input type="checkbox" className="checkbox h-3.5 w-3.5" checked={cell.mode === 'null'}
                      onChange={e => set(c.name, { mode: e.target.checked ? 'null' : 'value', value: '' })} /> Null</label>
                  )}
                  {!row && (c.default_value || c.is_identity) && (
                    <label className="flex items-center gap-1.5"><input type="checkbox" className="checkbox h-3.5 w-3.5" checked={cell.mode === 'default'}
                      onChange={e => set(c.name, { mode: e.target.checked ? 'default' : 'value', value: '' })} /> Default <span className="normal-case tracking-normal font-mono font-normal">{c.is_identity ? 'identity' : c.default_value}</span></label>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </form>
    </Modal>
  )
}
