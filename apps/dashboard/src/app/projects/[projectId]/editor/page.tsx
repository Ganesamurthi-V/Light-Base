'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import clsx from 'clsx'
import { Play, Plus, Download, FileCode2, History, X } from 'lucide-react'
import { adminApi, ApiError, type SqlResult, type SqlStatementResult } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { Spinner } from '@/components/ui'
import { cellText, downloadBlob, toCsv, timeAgo } from '@/lib/format'

const Monaco = dynamic(() => import('@monaco-editor/react'), { ssr: false, loading: () => <div className="p-4 hint">Loading editor…</div> })

interface Snippet { id: string; name: string; sql: string }
interface HistoryItem { sql: string; at: string; ok: boolean; ms?: number }

// {schema} becomes the project's schema: its roles are named proj_<id>_anon and proj_<id>_authenticated
const TEMPLATES: { name: string; sql: string }[] = [
  {
    name: 'Table with owner-only RLS',
    sql: `create table notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  body text not null,
  created_at timestamptz not null default now()
);

alter table notes enable row level security;

create policy "owners read" on notes for select to {schema}_authenticated
  using (user_id = auth.uid());
create policy "owners write" on notes for insert to {schema}_authenticated
  with check (user_id = auth.uid());
create policy "owners update" on notes for update to {schema}_authenticated
  using (user_id = auth.uid());
create policy "owners delete" on notes for delete to {schema}_authenticated
  using (user_id = auth.uid());`,
  },
  {
    name: 'Public read-only table',
    sql: `create table posts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  published boolean not null default false
);

alter table posts enable row level security;

create policy "anyone reads published" on posts for select
  to {schema}_anon, {schema}_authenticated using (published);`,
  },
  {
    name: 'RPC function',
    sql: `create or replace function add_numbers(a int, b int)
returns int language sql stable as $$
  select a + b
$$;

-- call it: POST /rest/v1/rpc/add_numbers {"a": 1, "b": 2}`,
  },
  {
    name: 'List tables and sizes',
    sql: `select c.relname as table,
       c.reltuples::bigint as approx_rows,
       pg_size_pretty(pg_total_relation_size(c.oid)) as size
from pg_class c
where c.relnamespace = current_schema()::regnamespace and c.relkind = 'r'
order by pg_total_relation_size(c.oid) desc;`,
  },
]

const newId = () => Math.random().toString(36).slice(2, 10)

export default function SqlEditorPage() {
  const { project } = useProject()
  const storeKey = `lb_sql_${project?.id}`
  const [snippets, setSnippets] = useState<Snippet[]>([])
  const [active, setActive] = useState<string>('')
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [result, setResult] = useState<SqlResult | null>(null)
  const [error, setError] = useState<{ message: string; detail?: string; hint?: string; position?: number; code?: string } | null>(null)
  const [running, setRunning] = useState(false)
  const [resultIdx, setResultIdx] = useState(0)
  const [panel, setPanel] = useState<'snippets' | 'history'>('snippets')
  const editorRef = useRef<any>(null)
  const monacoRef = useRef<any>(null)
  const runRef = useRef<() => void>(() => {})

  // load snippets from localStorage
  useEffect(() => {
    if (!project) return
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey) ?? 'null')
      if (saved?.snippets?.length) {
        setSnippets(saved.snippets); setActive(saved.active ?? saved.snippets[0].id); setHistory(saved.history ?? [])
        return
      }
    } catch { /* ignore */ }
    const first = { id: newId(), name: 'Untitled query', sql: 'select now();' }
    setSnippets([first]); setActive(first.id)
  }, [project, storeKey])

  useEffect(() => {
    if (project && snippets.length) localStorage.setItem(storeKey, JSON.stringify({ snippets, active, history: history.slice(0, 50) }))
  }, [snippets, active, history, project, storeKey])

  const current = snippets.find(s => s.id === active) ?? snippets[0]
  const update = (patch: Partial<Snippet>) => setSnippets(ss => ss.map(s => (s.id === current?.id ? { ...s, ...patch } : s)))

  const run = useCallback(async () => {
    if (!project || !current || running) return
    const ed = editorRef.current
    const sel = ed?.getModel()?.getValueInRange(ed.getSelection())
    const sql = (sel && sel.trim()) ? sel : current.sql
    if (!sql.trim()) return
    setRunning(true); setError(null)
    monacoRef.current?.editor.setModelMarkers(ed.getModel(), 'sql', [])
    try {
      const r = await adminApi(project.id).sql(sql)
      setResult(r); setResultIdx(Math.max(0, r.results.length - 1))
      setHistory(h => [{ sql, at: new Date().toISOString(), ok: true, ms: r.duration_ms }, ...h].slice(0, 50))
    } catch (e) {
      const body = e instanceof ApiError ? e.body : null
      const err = { message: e instanceof Error ? e.message : String(e), detail: body?.detail, hint: body?.hint, position: body?.position, code: body?.code }
      setError(err); setResult(null)
      setHistory(h => [{ sql, at: new Date().toISOString(), ok: false }, ...h].slice(0, 50))
      if (err.position && ed && monacoRef.current && !(sel && sel.trim())) {
        const pos = ed.getModel().getPositionAt(err.position - 1)
        monacoRef.current.editor.setModelMarkers(ed.getModel(), 'sql', [{
          startLineNumber: pos.lineNumber, startColumn: pos.column, endLineNumber: pos.lineNumber, endColumn: pos.column + 8,
          message: err.message, severity: 8,
        }])
      }
    } finally { setRunning(false) }
  }, [project, current, running])
  runRef.current = run

  function addSnippet(name = 'Untitled query', sql = '') {
    const s = { id: newId(), name, sql }
    setSnippets(ss => [...ss, s]); setActive(s.id)
  }
  function removeSnippet(id: string) {
    setSnippets(ss => {
      const next = ss.filter(s => s.id !== id)
      if (next.length === 0) next.push({ id: newId(), name: 'Untitled query', sql: '' })
      if (id === active) setActive(next[0].id)
      return next
    })
  }

  const shown: SqlStatementResult | null = result ? (result.results[resultIdx] ?? result) : null

  if (!project) return null
  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0">
      {/* Left: snippets / templates / history */}
      <aside className="lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-line flex flex-col max-h-64 lg:max-h-none bg-surface">
        <div className="p-4 border-b border-line">
          <h1 className="text-base text-fg">SQL Editor</h1>
        </div>
        <div className="flex border-b border-line">
          <button className={clsx('flex-1', panel === 'snippets' ? 'tab-active' : 'tab')} onClick={() => setPanel('snippets')}>Saved</button>
          <button className={clsx('flex-1', panel === 'history' ? 'tab-active' : 'tab')} onClick={() => setPanel('history')}>History</button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {panel === 'snippets' ? (
            <>
              <ul>
                {snippets.map(s => (
                  <li key={s.id} className={clsx('group flex items-center border-b border-line', s.id === current?.id ? 'bg-surface-3 text-fg' : 'hover:bg-surface-2')}>
                    <button className="flex-1 flex items-center gap-2 px-4 h-9 text-left text-sm min-w-0" onClick={() => setActive(s.id)}>
                      <FileCode2 size={13} className="shrink-0" /><span className="truncate">{s.name}</span>
                    </button>
                    <button className="px-3 h-9 opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => removeSnippet(s.id)} aria-label={`Delete ${s.name}`}><X size={13} /></button>
                  </li>
                ))}
              </ul>
              <button className="btn-ghost btn-sm m-3" onClick={() => addSnippet()}><Plus size={13} /> New query</button>
              <p className="px-4 pt-3 pb-1 text-xs font-medium text-dim border-t border-line">Templates</p>
              <ul className="pb-3">
                {TEMPLATES.map(t => (
                  <li key={t.name}><button className="w-full text-left px-4 py-1.5 text-xs hover:text-fg" onClick={() => addSnippet(t.name, t.sql.replaceAll('{schema}', project.db_schema))}>+ {t.name}</button></li>
                ))}
              </ul>
            </>
          ) : (
            <ul>
              {history.length === 0 && <li className="p-4 hint">Queries you run appear here.</li>}
              {history.map((h, i) => (
                <li key={i} className="border-b border-line">
                  <button className="w-full text-left px-4 py-2 hover:bg-surface-2" onClick={() => update({ sql: h.sql })}>
                    <span className="flex items-center gap-2 text-xs font-medium">
                      <span className={clsx('h-1.5 w-1.5 rounded-full', h.ok ? 'bg-brand' : 'bg-danger')} />{timeAgo(h.at)}{h.ms !== undefined && ` · ${h.ms}ms`}
                    </span>
                    <span className="block font-mono text-xs truncate mt-0.5">{h.sql.replace(/\s+/g, ' ')}</span>
                  </button>
                </li>
              ))}
              {history.length > 0 && <button className="btn-ghost btn-sm m-3" onClick={() => setHistory([])}><History size={13} /> Clear history</button>}
            </ul>
          )}
        </div>
      </aside>

      {/* Right: editor + results */}
      <section className="flex-1 min-w-0 min-h-0 flex flex-col">
        <div className="flex items-center gap-2 px-4 h-14 border-b border-line">
          <input className="input h-8 max-w-xs font-medium" value={current?.name ?? ''} onChange={e => update({ name: e.target.value })} aria-label="Query name" />
          <span className="hint hidden md:inline ml-2">Runs as the project owner. Ctrl/⌘ + Enter to run; select text to run part of it.</span>
          <button className="btn-primary ml-auto" onClick={run} disabled={running}>{running ? <Spinner size={14} /> : <Play size={14} />} Run</button>
        </div>
        <div className="h-[40%] min-h-[180px] border-b border-line">
          {current && (
            <Monaco
              key={current.id}
              language="sql"
              theme="lightbase-dark"
              beforeMount={monaco => {
                // Match the dashboard palette (canvas background, green keywords)
                monaco.editor.defineTheme('lightbase-dark', {
                  base: 'vs-dark', inherit: true,
                  rules: [
                    { token: 'keyword', foreground: '3ECF8E' },
                    { token: 'string', foreground: 'FFCDA1' },
                    { token: 'number', foreground: 'A0C4FF' },
                    { token: 'comment', foreground: '707070', fontStyle: 'italic' },
                  ],
                  colors: {
                    'editor.background': '#121212',
                    'editorGutter.background': '#121212',
                    'editor.lineHighlightBackground': '#1f1f1f',
                    'editorLineNumber.foreground': '#4d4d4d',
                    'editorLineNumber.activeForeground': '#b4b4b4',
                  },
                })
              }}
              value={current.sql}
              onChange={v => update({ sql: v ?? '' })}
              onMount={(editor, monaco) => {
                editorRef.current = editor; monacoRef.current = monaco
                editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current())
              }}
              options={{
                minimap: { enabled: false }, fontSize: 13, fontFamily: '"Source Code Pro", JetBrains Mono, ui-monospace, monospace',
                scrollBeyondLastLine: false, renderLineHighlight: 'line', padding: { top: 12 }, tabSize: 2, automaticLayout: true,
              }}
            />
          )}
        </div>

        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex flex-wrap items-center gap-2 px-4 min-h-[44px] border-b border-line bg-surface-2">
            <span className="text-xs font-medium">Results</span>
            {result && result.results.length > 1 && result.results.map((r, i) => (
              <button key={i} className={clsx('px-2 h-6 text-xs font-mono rounded border border-line', i === resultIdx ? 'bg-surface-3 text-fg' : 'bg-surface')} onClick={() => setResultIdx(i)}>
                {i + 1}. {r.command}
              </button>
            ))}
            {shown && (
              <span className="ml-auto flex items-center gap-3 text-xs font-mono">
                {shown.command} · {shown.rows.length ? `${shown.rows.length} rows` : `${shown.rowCount ?? 0} affected`} · {result!.duration_ms}ms
                {shown.rows.length > 0 && (
                  <button className="btn-secondary btn-sm" onClick={() => downloadBlob(new Blob([toCsv(shown.rows)], { type: 'text/csv' }), `${current?.name || 'query'}.csv`)}>
                    <Download size={13} /> CSV
                  </button>
                )}
              </span>
            )}
          </div>
          <div className="flex-1 overflow-auto">
            {error && (
              <div className="m-4 rounded-md border border-danger/40 bg-danger/10 p-4 space-y-1" role="alert">
                <p className="text-xs font-medium text-danger">Error{error.code ? ` · ${error.code}` : ''}</p>
                <p className="font-mono text-sm">{error.message}</p>
                {error.detail && <p className="text-xs"><b>Detail:</b> {error.detail}</p>}
                {error.hint && <p className="text-xs"><b>Hint:</b> {error.hint}</p>}
              </div>
            )}
            {!error && !shown && <p className="p-6 hint">Run a query to see results.</p>}
            {shown && shown.fields.length === 0 && (
              <p className="p-6 text-sm"><span className="badge-green mr-2">OK</span>{shown.command} completed{shown.rowCount !== null ? `, ${shown.rowCount} rows affected` : ''}.</p>
            )}
            {shown && shown.fields.length > 0 && (
              <table className="data-table min-w-full">
                <thead className="sticky top-0"><tr>{shown.fields.map(f => <th key={f} className="font-mono text-xs">{f}</th>)}</tr></thead>
                <tbody>
                  {shown.rows.map((r, i) => (
                    <tr key={i}>{shown.fields.map(f => (
                      <td key={f} className={clsx('font-mono text-xs max-w-[360px] truncate', r[f] === null && 'text-dim italic')} title={cellText(r[f])}>{cellText(r[f])}</td>
                    ))}</tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
