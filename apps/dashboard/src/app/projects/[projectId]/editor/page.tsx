'use client'
import { useState, useRef } from 'react'
import { useParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import { sqlApi, type SqlResult } from '@/lib/api'
import { Play, Loader2, Clock, Hash } from 'lucide-react'

const MonacoEditor = dynamic(() => import('@monaco-editor/react'), { ssr: false })

const DEFAULT_QUERY = `-- Welcome to the SQL Editor
-- Write your query below and press Run or Ctrl+Enter

SELECT table_name, table_type
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;
`

export default function SqlEditorPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const [query, setQuery] = useState(DEFAULT_QUERY)
  const [result, setResult] = useState<SqlResult | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function runQuery() {
    if (!query.trim() || running) return
    setRunning(true)
    setError(null)
    try {
      const res = await sqlApi.execute(projectId, query)
      setResult(res)
      if (res.error) setError(res.error)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setRunning(false)
    }
  }

  function handleEditorMount(editor: any, monaco: any) {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, runQuery)
  }

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-800">
        <h1 className="text-sm font-medium text-white">SQL Editor</h1>
        <button
          className="btn-primary text-xs"
          onClick={runQuery}
          disabled={running}
        >
          {running
            ? <><Loader2 size={13} className="animate-spin" /> Running…</>
            : <><Play size={13} /> Run  <kbd className="opacity-50 text-[10px] ml-1">⌘↵</kbd></>
          }
        </button>
      </div>

      {/* Editor — takes ~55% height */}
      <div className="h-[55%] border-b border-neutral-800">
        <MonacoEditor
          language="sql"
          value={query}
          onChange={v => setQuery(v ?? '')}
          onMount={handleEditorMount}
          theme="vs-dark"
          options={{
            fontSize: 13,
            fontFamily: 'JetBrains Mono, Fira Code, monospace',
            minimap: { enabled: false },
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            padding: { top: 12 },
            wordWrap: 'on',
          }}
        />
      </div>

      {/* Results panel */}
      <div className="flex-1 overflow-auto flex flex-col">
        {error ? (
          <div className="p-4">
            <div className="bg-red-900/20 border border-red-900 rounded-lg p-4">
              <p className="text-red-400 text-sm font-mono">{error}</p>
            </div>
          </div>
        ) : result ? (
          <>
            {/* Stats bar */}
            <div className="flex items-center gap-4 px-5 py-2 border-b border-neutral-800 text-xs text-neutral-500">
              <span className="flex items-center gap-1.5">
                <Hash size={11} /> {result.rowCount ?? result.rows.length} rows
              </span>
              <span className="flex items-center gap-1.5">
                <Clock size={11} /> {result.duration_ms}ms
              </span>
              <span className="badge-gray">{result.command}</span>
            </div>

            {/* Table */}
            {result.rows.length > 0 ? (
              <div className="overflow-auto flex-1">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="sticky top-0 bg-neutral-900">
                      {Object.keys(result.rows[0]).map(col => (
                        <th key={col} className="px-4 py-2 font-medium text-neutral-400 border-b border-neutral-800 whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, i) => (
                      <tr key={i} className="hover:bg-neutral-900/50 border-b border-neutral-800/50">
                        {Object.values(row).map((val, j) => (
                          <td key={j} className="px-4 py-2 font-mono text-neutral-300 whitespace-nowrap max-w-xs truncate">
                            {val === null
                              ? <span className="text-neutral-600 italic">null</span>
                              : String(val)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-6 text-center text-neutral-500 text-sm">
                Query executed — 0 rows returned
              </div>
            )}
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-neutral-600 text-sm">
            Run a query to see results
          </div>
        )}
      </div>
    </div>
  )
}
