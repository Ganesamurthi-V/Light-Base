'use client'
import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { adminApi, API_URL, type DbFunction, type Table } from '@/lib/api'
import { useProject } from '@/components/ProjectContext'
import { ErrorBox, Loading, PageHeader } from '@/components/ui'
import { CodeBlock } from '@/components/CodeBlock'

type Lang = 'js' | 'curl'

function sample(t: Table): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const c of t.columns) {
    if (c.is_identity || c.default_value) continue
    const u = c.udt_name
    out[c.name] = u === 'bool' ? true : /int|float|numeric/.test(u) ? 1 : u === 'uuid' ? '00000000-0000-0000-0000-000000000000'
      : /json/.test(u) ? {} : /timestamp|date/.test(u) ? new Date(0).toISOString() : 'value'
  }
  return out
}

export default function DocsPage() {
  const { project } = useProject()
  const [tables, setTables] = useState<Table[] | null>(null)
  const [fns, setFns] = useState<DbFunction[]>([])
  const [error, setError] = useState<unknown>(null)
  const [lang, setLang] = useState<Lang>('js')
  const [section, setSection] = useState('intro')

  useEffect(() => {
    if (!project) return
    const api = adminApi(project.id)
    Promise.all([api.tables(), api.functions()]).then(([t, f]) => { setTables(t); setFns(f) }).catch(setError)
  }, [project])

  const base = project ? `${API_URL}/v1/projects/${project.id}` : ''
  const nav = useMemo(() => [
    { id: 'intro', label: 'Getting started' },
    { id: 'auth', label: 'Authentication' },
    ...(tables ?? []).map(t => ({ id: `t:${t.name}`, label: t.name, group: 'Tables' })),
    ...fns.map(f => ({ id: `f:${f.name}`, label: `${f.name}()`, group: 'Functions' })),
    { id: 'storage', label: 'Storage' },
    { id: 'realtime', label: 'Realtime' },
  ], [tables, fns])

  if (!project) return null
  const H = `-H "apikey: ${project.anon_key.slice(0, 16)}…"`
  const table = tables?.find(t => `t:${t.name}` === section)
  const fn = fns.find(f => `f:${f.name}` === section)

  return (
    <>
      <PageHeader index="09. Reference" title="API Docs" description="Generated from your schema. Examples use the anon key; requests run as anon or, with a user’s access token, as authenticated, so your policies apply."
        actions={<div className="flex border-2 border-black">
          {(['js', 'curl'] as Lang[]).map(l => (
            <button key={l} onClick={() => setLang(l)} className={clsx('px-4 h-9 text-xs font-bold uppercase tracking-label', lang === l ? 'bg-black text-white' : 'bg-white hover:bg-swiss-muted')}>{l === 'js' ? 'JavaScript' : 'cURL'}</button>
          ))}
        </div>} />
      <div className="flex flex-col md:flex-row min-h-0">
        <nav className="md:w-56 shrink-0 border-b-2 md:border-b-0 md:border-r-2 border-black py-3 md:min-h-[60vh]" aria-label="Docs sections">
          {!tables && !error && <Loading />}
          {nav.map((n, i) => (
            <div key={n.id}>
              {'group' in n && n.group && (i === 0 || (nav[i - 1] as { group?: string }).group !== n.group) && (
                <p className="px-5 pt-4 pb-1 text-[10px] font-bold uppercase tracking-label text-swiss-dim">{n.group}</p>
              )}
              <button onClick={() => setSection(n.id)}
                className={clsx('w-full text-left px-5 py-1.5 text-sm', 'group' in n ? 'font-mono text-xs' : 'font-bold', section === n.id ? 'bg-black text-white' : 'hover:text-swiss-accent')}>
                {n.label}
              </button>
            </div>
          ))}
        </nav>
        <article className="flex-1 min-w-0 p-6 md:p-8 space-y-6 max-w-4xl">
          <ErrorBox error={error} />
          {section === 'intro' && (
            <>
              <Doc title="Install and connect">
                Install the SDK and create a client with your project’s URL, anon key and project id. The anon key is safe to ship in browsers; RLS policies decide what it can see.
              </Doc>
              <CodeBlock label="shell" code={`npm install @supabase-lite/sdk`} />
              <CodeBlock label="javascript" code={`import { createClient } from '@supabase-lite/sdk'

const sl = createClient('${API_URL}', '${project.anon_key}', {
  projectId: '${project.id}',
})`} />
              <Doc title="Base URLs">REST endpoints live under one base URL per project. Every request needs an <span className="code">apikey</span> header (or <span className="code">?apikey=</span>). A signed-in user also sends <span className="code">Authorization: Bearer &lt;access_token&gt;</span>.</Doc>
              <CodeBlock label="endpoints" code={`REST      ${base}/rest/v1/<table>
Auth      ${base}/auth
Storage   ${base}/storage
Realtime  ${API_URL.replace(/^http/, 'ws')}/realtime/v1/websocket?project_id=${project.id}&apikey=<key>`} />
            </>
          )}

          {section === 'auth' && (
            <>
              <Doc title="Sign up & sign in">Passwords are hashed with bcrypt. Sessions return a JWT access token and a rotating refresh token.</Doc>
              {lang === 'js' ? (
                <CodeBlock label="javascript" code={`const { data, error } = await sl.auth.signUp({ email: 'ada@example.com', password: 'secret123' })

const { data: { session } } = await sl.auth.signInWithPassword({ email: 'ada@example.com', password: 'secret123' })

const { data: { user } } = await sl.auth.getUser()

sl.auth.onAuthStateChange((event, session) => console.log(event, session))

await sl.auth.signOut()`} />
              ) : (
                <CodeBlock label="shell" code={`curl -X POST '${base}/auth/signup' ${H} \\
  -H "Content-Type: application/json" -d '{"email":"ada@example.com","password":"secret123"}'

curl -X POST '${base}/auth/token?grant_type=password' ${H} \\
  -H "Content-Type: application/json" -d '{"email":"ada@example.com","password":"secret123"}'

curl '${base}/auth/user' ${H} -H "Authorization: Bearer <access_token>"`} />
              )}
            </>
          )}

          {table && <TableDocs table={table} base={base} lang={lang} H={H} />}

          {fn && (
            <>
              <Doc title={`${fn.name}(${fn.arguments})`}>
                Returns <span className="code">{fn.returns_set ? `setof ${fn.return_type}` : fn.return_type}</span> · {fn.language} · {fn.volatility}{fn.security_definer && ' · security definer'}
              </Doc>
              {lang === 'js' ? (
                <CodeBlock label="javascript" code={`const { data, error } = await sl.rpc('${fn.name}', { ${fn.arg_names.map(a => `${a}: …`).join(', ')} })`} />
              ) : (
                <CodeBlock label="shell" code={`curl -X POST '${base}/rest/v1/rpc/${fn.name}' ${H} \\
  -H "Content-Type: application/json" -d '${JSON.stringify(Object.fromEntries(fn.arg_names.map(a => [a, '…'])))}'`} />
              )}
            </>
          )}

          {section === 'storage' && (
            <>
              <Doc title="Upload & download files">Files live in buckets. Public buckets serve files at a stable URL; private ones need a signed URL or an authenticated request.</Doc>
              {lang === 'js' ? (
                <CodeBlock label="javascript" code={`const bucket = sl.storage.from('avatars')

await bucket.upload('users/ada.png', file, { upsert: true })
const { data: blob } = await bucket.download('users/ada.png')
const { data: { publicUrl } } = bucket.getPublicUrl('users/ada.png')
const { data: { signedUrl } } = await bucket.createSignedUrl('users/ada.png', 3600)
const { data: files } = await bucket.list('users')
await bucket.remove(['users/ada.png'])`} />
              ) : (
                <CodeBlock label="shell" code={`curl -X POST '${base}/storage/object/avatars/users/ada.png' ${H} \\
  -H "Authorization: Bearer <access_token>" -H "Content-Type: image/png" --data-binary @ada.png

curl '${base}/storage/object/public/avatars/users/ada.png'`} />
              )}
            </>
          )}

          {section === 'realtime' && (
            <>
              <Doc title="Subscribe to changes">Enable realtime for a table, then listen for inserts, updates and deletes. Each client only receives rows its RLS policies let it select.</Doc>
              <CodeBlock label="javascript" code={`const channel = sl
  .channel('todos-feed')
  .on('postgres_changes', { event: '*', table: 'todos', filter: 'done=eq.false' }, (payload) => {
    console.log(payload.type, payload.new_record, payload.old_record)
  })
  .subscribe((status) => console.log(status))

// later
sl.removeChannel(channel)`} />
            </>
          )}
        </article>
      </div>
    </>
  )
}

function Doc({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="text-xl font-black uppercase tracking-tight">{title}</h2>
      <p className="text-sm text-swiss-dim mt-1 max-w-2xl">{children}</p>
    </div>
  )
}

function TableDocs({ table, base, lang, H }: { table: Table; base: string; lang: Lang; H: string }) {
  const url = `${base}/rest/v1/${table.name}`
  const body = JSON.stringify(sample(table))
  const pk = table.columns.find(c => c.is_primary_key)?.name ?? 'id'
  const js = lang === 'js'
  return (
    <>
      <div>
        <p className="eyebrow mb-1">Table</p>
        <h2 className="text-3xl font-black tracking-tighter font-mono">{table.name}</h2>
        {table.comment && <p className="text-sm text-swiss-dim mt-1">{table.comment}</p>}
        {!table.rls_enabled && <p className="mt-2 text-xs font-bold text-swiss-accent-dark uppercase tracking-label">RLS is disabled: the anon key has full access</p>}
      </div>
      <div className="border-2 border-black overflow-x-auto">
        <table className="data-table">
          <thead><tr><th>Column</th><th>Type</th><th>Required</th><th>Default</th></tr></thead>
          <tbody>{table.columns.map(c => (
            <tr key={c.name}>
              <td className="font-mono text-xs font-bold">{c.name}{c.is_primary_key && <span className="text-swiss-accent ml-1">●</span>}</td>
              <td className="font-mono text-xs">{c.type}</td>
              <td className="text-xs">{!c.nullable && !c.default_value && !c.is_identity ? 'yes' : 'no'}</td>
              <td className="font-mono text-xs text-swiss-dim">{c.is_identity ? 'identity' : c.default_value ?? '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>

      <h3 className="text-sm font-black uppercase tracking-[0.06em]"><span className="text-swiss-accent mr-2">A.</span>Read rows</h3>
      <CodeBlock label={js ? 'javascript' : 'shell'} code={js
        ? `const { data, error, count } = await sl
  .from('${table.name}')
  .select('*', { count: 'exact' })
  .eq('${pk}', 1)          // filters: eq, neq, gt, gte, lt, lte, like, ilike, in, is, contains…
  .order('${pk}', { ascending: false })
  .range(0, 9)`
        : `curl '${url}?select=*&${pk}=eq.1&order=${pk}.desc&limit=10' ${H}`} />

      <h3 className="text-sm font-black uppercase tracking-[0.06em]"><span className="text-swiss-accent mr-2">B.</span>Insert</h3>
      <CodeBlock label={js ? 'javascript' : 'shell'} code={js
        ? `const { data, error } = await sl.from('${table.name}').insert(${body}).select().single()`
        : `curl -X POST '${url}' ${H} \\
  -H "Content-Type: application/json" -H "Prefer: return=representation" \\
  -d '${body}'`} />

      <h3 className="text-sm font-black uppercase tracking-[0.06em]"><span className="text-swiss-accent mr-2">C.</span>Update</h3>
      <CodeBlock label={js ? 'javascript' : 'shell'} code={js
        ? `const { data, error } = await sl.from('${table.name}').update(${body}).eq('${pk}', 1).select()`
        : `curl -X PATCH '${url}?${pk}=eq.1' ${H} \\
  -H "Content-Type: application/json" -d '${body}'`} />

      <h3 className="text-sm font-black uppercase tracking-[0.06em]"><span className="text-swiss-accent mr-2">D.</span>Delete</h3>
      <CodeBlock label={js ? 'javascript' : 'shell'} code={js
        ? `const { error } = await sl.from('${table.name}').delete().eq('${pk}', 1)`
        : `curl -X DELETE '${url}?${pk}=eq.1' ${H}`} />
    </>
  )
}
