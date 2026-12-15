'use client'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import clsx from 'clsx'
import {
  Plus, RefreshCw, Download, Trash2, Pencil, Search, Filter, X, ArrowUp, ArrowDown, ChevronLeft, ChevronRight,
  Table2, ShieldCheck, Radio, KeyRound, Link2,
} from 'lucide-react'
import { adminApi, restApi, type Column, type Table, type TableDetail } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { EmptyState, ErrorBox, Loading, Spinner, Toggle } from '@/components/ui'
import { confirm } from '@/components/Confirm'
import { toast } from '@/lib/toast'
import { cellText, downloadBlob, formatNumber, toCsv } from '@/lib/format'
import { CreateTableModal } from '@/components/database/CreateTableModal'
import { ColumnModal } from '@/components/database/ColumnModal'
import { RowModal, matchFor } from '@/components/database/RowModal'
import { FILTER_OPS } from '@/components/database/types'

export default function DatabasePage() {
  return <Suspense fallback={<Loading />}><TableEditor /></Suspense>
}

function TableEditor() {
  const { project } = useProject()
  const router = useRouter()
  const params = useSearchParams()
  const selected = params.get('table')
  const [tables, setTables] = useState<Table[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)

  const loadTables = useCallback(async () => {
    if (!project) return
    try { setTables(await adminApi(project.id).tables()) } catch (e) { setError(e) }
  }, [project])
  useEffect(() => { loadTables() }, [loadTables])

  const select = (name: string | null) =>
    router.replace(name ? `/projects/${project!.id}/database?table=${encodeURIComponent(name)}` : `/projects/${project!.id}/database`)

  useEffect(() => {
    if (tables && !selected && tables.length) select(tables[0].name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tables, selected])

  if (!project) return null
  const filtered = (tables ?? []).filter(t => t.name.toLowerCase().includes(search.toLowerCase()))
  const current = tables?.find(t => t.name === selected) ?? null

  return (
    <div className="flex flex-col md:flex-row h-full min-h-0">
      <aside className="md:w-64 shrink-0 border-b-4 md:border-b-0 md:border-r-4 border-black flex flex-col md:h-full bg-white">
        <div className="p-4 border-b-2 border-black swiss-dots">
          <p className="eyebrow mb-1">02. Table editor</p>
          <h1 className="text-2xl font-black uppercase tracking-tighter">Tables</h1>
          <button className="btn-primary w-full mt-4" onClick={() => setCreating(true)}><Plus size={14} /> New table</button>
        </div>
        <div className="p-3 border-b-2 border-black">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-swiss-dim" />
            <input className="input h-8 pl-8" placeholder="Search tables" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search tables" />
          </div>
        </div>
        <ul className="flex-1 overflow-y-auto max-h-56 md:max-h-none">
          {!tables && !error && <li><Loading /></li>}
          {filtered.map(t => (
            <li key={t.name}>
              <button onClick={() => select(t.name)}
                className={clsx('w-full flex items-center justify-between gap-2 px-4 h-10 text-left text-sm font-mono border-b border-swiss-soft transition-colors duration-150',
                  t.name === selected ? 'bg-black text-white' : 'hover:bg-swiss-muted')}>
                <span className="flex items-center gap-2 min-w-0"><Table2 size={13} className="shrink-0" /><span className="truncate">{t.name}</span></span>
                <span className="flex items-center gap-1 shrink-0">
                  {!t.rls_enabled && !t.kind && <span title="RLS disabled" className="h-2 w-2 bg-swiss-accent" />}
                  <span className={clsx('text-[10px]', t.name === selected ? 'text-white/60' : 'text-swiss-dim')}>{formatNumber(t.row_count)}</span>
                </span>
              </button>
            </li>
          ))}
          {tables && filtered.length === 0 && <li className="p-4 hint">No tables{search && ' match'}.</li>}
        </ul>
      </aside>

      <section className="flex-1 min-w-0 min-h-0 flex flex-col">
        <ErrorBox error={error} />
        {tables && tables.length === 0 ? (
          <EmptyState icon={<Table2 size={20} />} title="No tables yet"
            action={<button className="btn-primary" onClick={() => setCreating(true)}><Plus size={14} /> Create your first table</button>}>
            Every table you create gets a REST endpoint at <span className="code">/rest/v1/&lt;table&gt;</span> instantly.
          </EmptyState>
        ) : current ? (
          <TableView key={current.name} projectId={project.id} table={current} tables={tables!} onChanged={loadTables}
            onDropped={() => { select(null); loadTables() }} onRenamed={n => { loadTables().then(() => select(n)) }} />
        ) : tables && selected ? (
          <EmptyState title="Table not found">The table <span className="code">{selected}</span> no longer exists.</EmptyState>
        ) : null}
      </section>

      <CreateTableModal projectId={project.id} tables={tables ?? []} open={creating} onClose={() => setCreating(false)}
        onCreated={n => loadTables().then(() => select(n))} />
    </div>
  )
}

// ─── Single table ────────────────────────────────────────────────────────────

const PAGE_SIZE = 100
interface FilterRow { column: string; op: string; value: string }

function TableView({ projectId, table, tables, onChanged, onDropped, onRenamed }: {
  projectId: string; table: Table; tables: Table[]; onChanged: () => void; onDropped: () => void; onRenamed: (n: string) => void
}) {
  const [tab, setTab] = useState<'data' | 'structure'>('data')
  const isView = !!table.kind

  async function drop() {
    const ok = await confirm({
      title: `Drop ${table.name}?`, danger: true, confirmText: 'Drop table', typeToConfirm: table.name,
      message: <>All rows in <b>{table.name}</b> are deleted permanently, along with its policies and dependent views.</>,
    })
    if (!ok) return
    try { await adminApi(projectId).dropTable(table.name, true); toast.success('Table dropped'); onDropped() } catch (e) { toast.error(e) }
  }

  async function rename() {
    const name = window.prompt('New table name', table.name)?.trim()
    if (!name || name === table.name) return
    try { await adminApi(projectId).updateTable(table.name, { name }); toast.success('Table renamed'); onRenamed(name) } catch (e) { toast.error(e) }
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex flex-wrap items-end justify-between gap-3 px-5 pt-5 border-b-2 border-black">
        <div className="min-w-0 pb-3">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-2xl md:text-3xl font-black tracking-tighter font-mono truncate">{table.name}</h2>
            {isView && <span className="badge-gray">{table.kind?.replace('_', ' ')}</span>}
            {!isView && (table.rls_enabled ? <span className="badge-green">RLS on</span> : <span className="badge-red">RLS off</span>)}
            {table.realtime_enabled && <span className="badge-solid">Realtime</span>}
          </div>
          {table.comment && <p className="hint mt-1">{table.comment}</p>}
        </div>
        <div className="flex items-end gap-4">
          <div className="flex">
            <button className={tab === 'data' ? 'tab-active' : 'tab'} onClick={() => setTab('data')}>Data</button>
            <button className={tab === 'structure' ? 'tab-active' : 'tab'} onClick={() => setTab('structure')}>Structure</button>
          </div>
          {!isView && (
            <div className="flex gap-1 pb-2">
              <button className="btn-ghost btn-sm" onClick={rename}>Rename</button>
              <button className="btn-ghost btn-sm text-swiss-accent-dark" onClick={drop}><Trash2 size={13} /> Drop</button>
            </div>
          )}
        </div>
      </div>
      {!isView && !table.rls_enabled && (
        <div className="px-5 py-2 bg-swiss-accent text-white text-xs font-bold uppercase tracking-label">
          Row level security is off: anyone with the anon key can read and write every row in this table.
        </div>
      )}
      {tab === 'data'
        ? <DataGrid projectId={projectId} table={table} onChanged={onChanged} />
        : <Structure projectId={projectId} table={table} tables={tables} onChanged={onChanged} />}
    </div>
  )
}

function DataGrid({ projectId, table, onChanged }: { projectId: string; table: Table; onChanged: () => void }) {
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null)
  const [count, setCount] = useState<number | null>(null)
  const [page, setPage] = useState(0)
  const [order, setOrder] = useState<{ column: string; asc: boolean } | null>(null)
  const [filters, setFilters] = useState<FilterRow[]>([])
  const [draftFilters, setDraftFilters] = useState<FilterRow[]>([])
  const [showFilters, setShowFilters] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [editing, setEditing] = useState<Record<string, unknown> | null | undefined>(undefined)
  const [expanded, setExpanded] = useState<{ col: string; value: unknown } | null>(null)

  const columns = table.columns
  const hasPk = columns.some(c => c.is_primary_key)
  const editable = hasPk && !table.kind

  const query = useMemo(() => {
    const p = new URLSearchParams()
    p.set('select', '*')
    p.set('limit', String(PAGE_SIZE))
    p.set('offset', String(page * PAGE_SIZE))
    const pk = columns.filter(c => c.is_primary_key).map(c => `${c.name}.asc`)
    if (order) p.set('order', `${order.column}.${order.asc ? 'asc' : 'desc'}`)
    else if (pk.length) p.set('order', pk.join(','))
    for (const f of filters) {
      if (!f.column) continue
      const v = f.op === 'in' ? `(${f.value})` : f.op === 'is' ? (f.value || 'null').toLowerCase() : f.value
      p.append(f.column, `${f.op}.${v}`)
    }
    return p
  }, [columns, page, order, filters])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await restApi(projectId).select(table.name, query)
      setRows(res.rows); setCount(res.count); setSelected(new Set())
    } catch (e) { setError(e) } finally { setLoading(false) }
  }, [projectId, table.name, query])
  useEffect(() => { load() }, [load])

  const refresh = () => { load(); onChanged() }

  function sortBy(col: string) {
    setPage(0)
    setOrder(o => (o?.column === col ? (o.asc ? { column: col, asc: false } : null) : { column: col, asc: true }))
  }

  async function deleteSelected() {
    if (!rows) return
    const targets = [...selected].map(i => rows[i])
    const ok = await confirm({ title: `Delete ${targets.length} row${targets.length > 1 ? 's' : ''}?`, danger: true, confirmText: 'Delete' })
    if (!ok) return
    try {
      for (const r of targets) {
        const m = matchFor(columns, r)
        if (m) await restApi(projectId).remove(table.name, m)
      }
      toast.success('Deleted')
      refresh()
    } catch (e) { toast.error(e) }
  }

  async function exportCsv() {
    try {
      const all: Record<string, unknown>[] = []
      for (let offset = 0; offset < 50_000; offset += 1000) {
        const p = new URLSearchParams(query)
        p.set('limit', '1000'); p.set('offset', String(offset))
        const { rows: chunk } = await restApi(projectId).select(table.name, p)
        all.push(...chunk)
        if (chunk.length < 1000) break
      }
      downloadBlob(new Blob([toCsv(all)], { type: 'text/csv' }), `${table.name}.csv`)
    } catch (e) { toast.error(e) }
  }

  const pages = count !== null ? Math.max(1, Math.ceil(count / PAGE_SIZE)) : null
  const allSelected = !!rows?.length && selected.size === rows.length

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b-2 border-black bg-swiss-muted">
        {editable && <button className="btn-primary btn-sm" onClick={() => setEditing(null)}><Plus size={13} /> Insert row</button>}
        <button className={clsx('btn-sm', filters.length ? 'btn-primary' : 'btn-secondary')}
          onClick={() => { setDraftFilters(filters.length ? filters : [{ column: columns[0]?.name ?? '', op: 'eq', value: '' }]); setShowFilters(v => !v) }}>
          <Filter size={13} /> Filter{filters.length ? ` (${filters.length})` : ''}
        </button>
        <button className="btn-secondary btn-sm" onClick={refresh} aria-label="Refresh">{loading ? <Spinner size={13} /> : <RefreshCw size={13} />}</button>
        <button className="btn-secondary btn-sm" onClick={exportCsv}><Download size={13} /> CSV</button>
        {selected.size > 0 && (
          <button className="btn-danger btn-sm" onClick={deleteSelected}><Trash2 size={13} /> Delete {selected.size}</button>
        )}
        {!hasPk && !table.kind && <span className="hint">No primary key: rows are read-only here.</span>}
        <div className="ml-auto flex items-center gap-2 text-xs font-mono">
          <span>{count !== null ? `${formatNumber(count)} rows` : ''}</span>
          <button className="btn-icon btn-secondary" disabled={page === 0} onClick={() => setPage(p => p - 1)} aria-label="Previous page"><ChevronLeft size={14} /></button>
          <span>{page + 1}{pages ? ` / ${pages}` : ''}</span>
          <button className="btn-icon btn-secondary" disabled={pages !== null && page + 1 >= pages} onClick={() => setPage(p => p + 1)} aria-label="Next page"><ChevronRight size={14} /></button>
        </div>
      </div>

      {showFilters && (
        <div className="px-5 py-3 border-b-2 border-black space-y-2 bg-white">
          {draftFilters.map((f, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <span className="w-12 text-[10px] font-bold uppercase tracking-label text-swiss-dim">{i === 0 ? 'Where' : 'And'}</span>
              <select className="input h-8 w-44 font-mono" value={f.column} onChange={e => setDraftFilters(fs => fs.map((x, j) => (j === i ? { ...x, column: e.target.value } : x)))}>
                {columns.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
              <select className="input h-8 w-24" value={f.op} onChange={e => setDraftFilters(fs => fs.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))}>
                {FILTER_OPS.map(o => <option key={o.op} value={o.op}>{o.label}</option>)}
              </select>
              <input className="input h-8 flex-1 min-w-[160px] font-mono" value={f.value}
                placeholder={f.op === 'in' ? 'a,b,c' : f.op === 'is' ? 'null | true | false' : f.op.includes('like') ? '%text%' : 'value'}
                onChange={e => setDraftFilters(fs => fs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                onKeyDown={e => { if (e.key === 'Enter') { setPage(0); setFilters(draftFilters) } }} />
              <button className="btn-icon btn-ghost" onClick={() => setDraftFilters(fs => fs.filter((_, j) => j !== i))} aria-label="Remove filter"><X size={14} /></button>
            </div>
          ))}
          <div className="flex gap-2 pt-1">
            <button className="btn-ghost btn-sm" onClick={() => setDraftFilters(fs => [...fs, { column: columns[0]?.name ?? '', op: 'eq', value: '' }])}><Plus size={13} /> Add filter</button>
            <button className="btn-primary btn-sm ml-auto" onClick={() => { setPage(0); setFilters(draftFilters) }}>Apply</button>
            {filters.length > 0 && <button className="btn-secondary btn-sm" onClick={() => { setFilters([]); setDraftFilters([]); setShowFilters(false) }}>Clear</button>}
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-auto">
        {error ? <div className="p-5"><ErrorBox error={error} /></div> : !rows ? <Loading /> : (
          <table className="data-table min-w-full">
            <thead className="sticky top-0 z-10">
              <tr>
                {editable && (
                  <th className="w-10"><input type="checkbox" className="checkbox" aria-label="Select all" checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((_, i) => i)))} /></th>
                )}
                {columns.map(c => (
                  <th key={c.name} className="whitespace-nowrap">
                    <button className="flex items-center gap-1.5 hover:text-swiss-accent" onClick={() => sortBy(c.name)}>
                      {c.is_primary_key && <KeyRound size={11} className="text-swiss-accent" />}
                      <span className="normal-case tracking-normal font-mono text-xs">{c.name}</span>
                      <span className="font-mono font-normal normal-case tracking-normal text-[10px] text-swiss-dim">{c.udt_name}</span>
                      {order?.column === c.name && (order.asc ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                  </th>
                ))}
                {editable && <th className="w-12" />}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={columns.length + 2} className="!py-10 text-center hint">No rows{filters.length ? ' match these filters' : ''}.</td></tr>
              )}
              {rows.map((r, i) => (
                <tr key={i} className={clsx(selected.has(i) && '!bg-swiss-muted')}>
                  {editable && (
                    <td><input type="checkbox" className="checkbox" aria-label="Select row" checked={selected.has(i)}
                      onChange={() => setSelected(s => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n })} /></td>
                  )}
                  {columns.map(c => {
                    const v = r[c.name]
                    const text = cellText(v)
                    return (
                      <td key={c.name} className={clsx('font-mono text-xs max-w-[320px] truncate cursor-default', v === null && 'text-swiss-dim italic')}
                        title={text.length > 40 ? 'Double-click to expand' : text}
                        onDoubleClick={() => setExpanded({ col: c.name, value: v })}>
                        {text.length > 120 ? text.slice(0, 120) + '…' : text}
                      </td>
                    )
                  })}
                  {editable && (
                    <td><button className="btn-icon btn-ghost" onClick={() => setEditing(r)} aria-label="Edit row"><Pencil size={13} /></button></td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <RowModal projectId={projectId} table={table.name} columns={columns} row={editing ?? null}
        open={editing !== undefined} onClose={() => setEditing(undefined)} onSaved={refresh} />

      {expanded && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onMouseDown={() => setExpanded(null)}>
          <div className="w-full max-w-2xl bg-white border-4 border-black" onMouseDown={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b-2 border-black">
              <span className="font-mono font-bold">{expanded.col}</span>
              <button className="btn-icon btn-ghost" onClick={() => setExpanded(null)} aria-label="Close"><X size={14} /></button>
            </div>
            <pre className="p-5 max-h-[60vh] overflow-auto text-xs font-mono whitespace-pre-wrap break-all">
              {typeof expanded.value === 'object' && expanded.value !== null ? JSON.stringify(expanded.value, null, 2) : cellText(expanded.value)}
            </pre>
          </div>
        </div>
      )}
    </div>
  )
}

function Structure({ projectId, table, tables, onChanged }: { projectId: string; table: Table; tables: Table[]; onChanged: () => void }) {
  const [detail, setDetail] = useState<TableDetail | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [editing, setEditing] = useState<Column | null | undefined>(undefined)
  const api = adminApi(projectId)
  const isView = !!table.kind

  const load = useCallback(() => {
    adminApi(projectId).table(table.name).then(setDetail).catch(setError)
  }, [projectId, table.name])
  useEffect(() => { load() }, [load])
  const reload = () => { load(); onChanged() }

  async function toggle(patch: { rls_enabled?: boolean; realtime_enabled?: boolean }) {
    try { await api.updateTable(table.name, patch); toast.success('Saved'); reload() } catch (e) { toast.error(e) }
  }

  async function dropColumn(c: Column) {
    const ok = await confirm({ title: `Drop column ${c.name}?`, danger: true, confirmText: 'Drop column', message: 'The column and all of its data are deleted.' })
    if (!ok) return
    try { await api.dropColumn(table.name, c.name); toast.success('Column dropped'); reload() } catch (e) { toast.error(e) }
  }

  if (error) return <div className="p-5"><ErrorBox error={error} /></div>
  if (!detail) return <Loading />

  return (
    <div className="flex-1 overflow-auto p-5 space-y-6">
      {!isView && (
        <div className="grid md:grid-cols-2 border-2 border-black">
          <div className="flex items-start gap-4 p-4 border-b-2 md:border-b-0 md:border-r-2 border-black">
            <ShieldCheck size={18} className="mt-0.5" />
            <div className="flex-1">
              <p className="text-xs font-black uppercase tracking-label">Row level security</p>
              <p className="hint mt-1">{detail.policies.length} polic{detail.policies.length === 1 ? 'y' : 'ies'} on this table.</p>
            </div>
            <Toggle checked={table.rls_enabled} onChange={v => toggle({ rls_enabled: v })} label="Row level security" />
          </div>
          <div className="flex items-start gap-4 p-4">
            <Radio size={18} className="mt-0.5" />
            <div className="flex-1">
              <p className="text-xs font-black uppercase tracking-label">Realtime</p>
              <p className="hint mt-1">Stream changes to subscribed clients (RLS applies).</p>
            </div>
            <Toggle checked={table.realtime_enabled} onChange={v => toggle({ realtime_enabled: v })} label="Realtime" />
          </div>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-black uppercase tracking-[0.06em]"><span className="text-swiss-accent mr-2">A.</span>Columns</h3>
          {!isView && <button className="btn-primary btn-sm" onClick={() => setEditing(null)}><Plus size={13} /> Add column</button>}
        </div>
        <div className="border-2 border-black overflow-x-auto">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Type</th><th>Default</th><th>Constraints</th><th /></tr></thead>
            <tbody>
              {detail.columns.map(c => (
                <tr key={c.name}>
                  <td className="font-mono text-xs font-bold">{c.name}</td>
                  <td className="font-mono text-xs">{c.type}</td>
                  <td className="font-mono text-xs text-swiss-dim max-w-[240px] truncate">{c.is_identity ? 'identity' : c.default_value ?? '—'}</td>
                  <td className="space-x-1 whitespace-nowrap">
                    {c.is_primary_key && <span className="badge-solid">PK</span>}
                    {c.is_unique && !c.is_primary_key && <span className="badge-gray">unique</span>}
                    {!c.nullable && !c.is_primary_key && <span className="badge-gray">not null</span>}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    {!isView && <>
                      <button className="btn-icon btn-ghost" onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}><Pencil size={13} /></button>
                      <button className="btn-icon btn-ghost" onClick={() => dropColumn(c)} aria-label={`Drop ${c.name}`}><Trash2 size={13} /></button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div>
          <h3 className="text-sm font-black uppercase tracking-[0.06em] mb-2"><span className="text-swiss-accent mr-2">B.</span>Indexes</h3>
          <ul className="border-2 border-black divide-y divide-swiss-soft">
            {detail.indexes.length === 0 && <li className="p-3 hint">No indexes.</li>}
            {detail.indexes.map(i => (
              <li key={i.name} className="p-3"><p className="font-mono text-xs font-bold">{i.name}</p><p className="font-mono text-[11px] text-swiss-dim break-all">{i.definition}</p></li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-black uppercase tracking-[0.06em] mb-2"><span className="text-swiss-accent mr-2">C.</span>Foreign keys</h3>
          <ul className="border-2 border-black divide-y divide-swiss-soft">
            {detail.foreign_keys.length === 0 && <li className="p-3 hint">No foreign keys.</li>}
            {detail.foreign_keys.map(f => (
              <li key={f.name} className="p-3 flex gap-2"><Link2 size={13} className="mt-0.5 shrink-0" />
                <div><p className="font-mono text-xs font-bold">{f.name}</p><p className="font-mono text-[11px] text-swiss-dim break-all">{f.definition}</p></div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <ColumnModal projectId={projectId} table={table.name} column={editing ?? null} tables={tables}
        open={editing !== undefined} onClose={() => setEditing(undefined)} onSaved={reload} />
    </div>
  )
}
