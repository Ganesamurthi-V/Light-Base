/**
 * End-to-end tests against a real PostgreSQL database.
 *
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/lightbase_test pnpm test
 *
 * Skipped automatically when the database is unreachable.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import http from 'http'
import type { AddressInfo } from 'net'
import { WebSocket } from 'ws'
import pg from 'pg'

// Capture outgoing emails (confirmation / recovery links)
const sentEmails: { to: string; subject: string; html: string }[] = []
vi.mock('../src/lib/email.js', () => ({
  sendEmail: async (m: { to: string; subject: string; html: string }) => { sentEmails.push(m) },
  escapeHtml: (s: string) => s,
}))

const dbUrl = process.env.DATABASE_URL!

async function dbAvailable(): Promise<boolean> {
  const c = new pg.Client({ connectionString: dbUrl, connectionTimeoutMillis: 2000 })
  try {
    await c.connect()
    await c.end()
    return true
  } catch {
    return false
  }
}

const available = await dbAvailable()

describe.skipIf(!available)('Lightbase API (integration)', () => {
  let server: http.Server
  let base: string
  let stopRealtime: () => Promise<void>
  let closePools: () => Promise<void>
  let pool: pg.Pool

  // Shared state across the ordered tests
  let platformToken = ''
  let project: any
  let project2: any
  let userA: any
  let userB: any
  let userC: any

  async function call(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; raw?: BodyInit } = {}) {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) }
    let body: BodyInit | undefined = opts.raw
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(opts.body)
    }
    const res = await fetch(base + path, { method, headers, body, redirect: 'manual' })
    const text = await res.text()
    let json: any = null
    try { json = text ? JSON.parse(text) : null } catch { json = text }
    return { status: res.status, body: json, headers: res.headers }
  }

  const platform = (method: string, path: string, body?: unknown) =>
    call(method, path, { body, headers: { authorization: `Bearer ${platformToken}` } })

  const rest = (p: any, method: string, path: string, opts: { key?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    call(method, `/v1/projects/${p.id}/rest/v1${path}`, {
      body: opts.body,
      headers: {
        ...(opts.key !== undefined ? { apikey: opts.key } : { apikey: p.anon_key }),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.headers ?? {}),
      },
    })

  const sql = async (p: any, query: string) => {
    const r = await platform('POST', `/platform/projects/${p.id}/sql`, { query })
    return r
  }

  beforeAll(async () => {
    const { runMigrations } = await import('../src/database/migrations/runner.js')
    const { createApp } = await import('../src/app.js')
    const realtime = await import('../src/realtime/realtimeServer.js')
    const projectDb = await import('../src/database/projectDb.js')
    const poolMod = await import('../src/database/pool.js')
    const storage = await import('../src/storage/drivers.js')
    pool = poolMod.pool
    await runMigrations()
    await storage.initStorage()
    server = http.createServer(createApp())
    realtime.attachRealtimeServer(server)
    stopRealtime = realtime.stopRealtime
    closePools = projectDb.closeAllProjectPools
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    if (project) await platform('DELETE', `/platform/projects/${project.id}`)
    if (project2) await platform('DELETE', `/platform/projects/${project2.id}`)
    await stopRealtime?.()
    await closePools?.()
    await new Promise(r => server?.close(r))
    await pool?.end()
  })

  // ─── Platform ──────────────────────────────────────────────────────────────

  it('registers a platform user and creates isolated projects', async () => {
    const email = `owner-${Date.now()}@example.com`
    const reg = await call('POST', '/platform/auth/register', { body: { email, password: 'password123' } })
    expect(reg.status).toBe(201)
    platformToken = reg.body.token

    const me = await platform('GET', '/platform/auth/me')
    expect(me.body.email).toBe(email)

    const p1 = await platform('POST', '/platform/projects', { name: 'Test One' })
    expect(p1.status).toBe(201)
    expect(p1.body.db_schema).toMatch(/^proj_[0-9a-f]{32}$/)
    expect(p1.body.db_password).toBeUndefined()
    project = p1.body

    const p2 = await platform('POST', '/platform/projects', { name: 'Test Two' })
    project2 = p2.body

    const list = await platform('GET', '/platform/projects')
    expect(list.body.map((p: any) => p.id)).toEqual(expect.arrayContaining([project.id, project2.id]))
  })

  it('sandboxes the SQL editor to the project schema', async () => {
    const denied = await sql(project, 'SELECT * FROM public.platform_users')
    expect(denied.status).toBe(400)
    expect(denied.body.error).toMatch(/permission denied/)

    const escape = await sql(project, 'RESET ROLE; SELECT current_user AS u')
    expect(escape.body.rows[0].u).toBe(`${project.db_schema}_owner`)

    const other = await sql(project, `SELECT * FROM ${project2.db_schema}.anything`)
    expect(other.status).toBe(400)
  })

  it('creates tables, policies and functions through the SQL editor', async () => {
    const r = await sql(project, `
      CREATE TABLE todos (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        user_id uuid NOT NULL DEFAULT auth.uid(),
        title text NOT NULL,
        done boolean NOT NULL DEFAULT false,
        meta jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE todos ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "own select" ON todos FOR SELECT TO ${project.db_schema}_authenticated USING (user_id = auth.uid());
      CREATE POLICY "own insert" ON todos FOR INSERT TO ${project.db_schema}_authenticated WITH CHECK (user_id = auth.uid());
      CREATE POLICY "own update" ON todos FOR UPDATE TO ${project.db_schema}_authenticated USING (user_id = auth.uid());
      CREATE POLICY "own delete" ON todos FOR DELETE TO ${project.db_schema}_authenticated USING (user_id = auth.uid());

      CREATE TABLE posts (id serial PRIMARY KEY, title text NOT NULL, tags text[]);
      CREATE TABLE comments (id serial PRIMARY KEY, post_id int REFERENCES posts(id) ON DELETE CASCADE, body text);
      INSERT INTO posts (title, tags) VALUES ('Hello', '{a,b}'), ('World', '{b}'), ('Third', NULL);
      INSERT INTO comments (post_id, body) VALUES (1, 'c1'), (1, 'c2'), (2, 'c3');

      CREATE FUNCTION add(a int, b int) RETURNS int LANGUAGE sql AS $$ SELECT a + b $$;
      CREATE FUNCTION posts_with_tag(tag text) RETURNS SETOF posts LANGUAGE sql STABLE AS $$ SELECT * FROM posts WHERE tag = ANY(tags) $$;
      CREATE FUNCTION whoami() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(auth.uid()::text, 'nobody') $$;
    `)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.results.length).toBeGreaterThan(5)
  })

  it('returns dates as plain dates and numerics as numbers when they are exact', async () => {
    const r = await sql(project, `
      CREATE TABLE typed (id int PRIMARY KEY, day date, days date[], price numeric(10, 2), big numeric);
      INSERT INTO typed VALUES
        (1, '2026-12-17', '{2026-12-17,2026-12-18}', 10.50, 12345678901234567890.123),
        (2, NULL, NULL, NULL, 'NaN');
    `)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const rows = await rest(project, 'GET', '/typed?order=id')
    expect(rows.body).toEqual([
      { id: 1, day: '2026-12-17', days: ['2026-12-17', '2026-12-18'], price: 10.5, big: '12345678901234567890.123' },
      { id: 2, day: null, days: null, price: null, big: 'NaN' },
    ])
  })

  // ─── API keys ──────────────────────────────────────────────────────────────

  it('rejects missing, wrong and cross-project credentials', async () => {
    expect((await rest(project, 'GET', '/posts', { key: '' })).status).toBe(401)
    expect((await rest(project, 'GET', '/posts', { key: 'nope' })).status).toBe(401)
    expect((await rest(project, 'GET', '/posts', { key: project2.anon_key })).status).toBe(401)
  })

  it('serves anon reads on tables without RLS', async () => {
    const r = await rest(project, 'GET', '/posts?order=id')
    expect(r.status).toBe(200)
    expect(r.body.map((p: any) => p.title)).toEqual(['Hello', 'World', 'Third'])
  })

  // ─── Auth ──────────────────────────────────────────────────────────────────

  it('signs users up and in', async () => {
    const authUrl = `/v1/projects/${project.id}/auth`
    const h = { apikey: project.anon_key }
    const a = await call('POST', `${authUrl}/signup`, { body: { email: 'a@example.com', password: 'secret123', data: { name: 'A' } }, headers: h })
    expect(a.status).toBe(201)
    expect(a.body.access_token).toBeTruthy()
    userA = a.body

    const b = await call('POST', `${authUrl}/signup`, { body: { email: 'b@example.com', password: 'secret123' }, headers: h })
    userB = b.body

    const dup = await call('POST', `${authUrl}/signup`, { body: { email: 'a@example.com', password: 'secret123' }, headers: h })
    expect(dup.status).toBe(409)

    const bad = await call('POST', `${authUrl}/token`, { body: { grant_type: 'password', email: 'a@example.com', password: 'wrong' }, headers: h })
    expect(bad.status).toBe(401)

    const login = await call('POST', `${authUrl}/token?grant_type=password`, { body: { email: 'A@example.com', password: 'secret123' }, headers: h })
    expect(login.status).toBe(200)
    userA = login.body

    const me = await call('GET', `${authUrl}/user`, { headers: { ...h, authorization: `Bearer ${userA.access_token}` } })
    expect(me.body.email).toBe('a@example.com')
    expect(me.body.user_metadata).toEqual({ name: 'A' })
  })

  it('rejects a user token on another project', async () => {
    const r = await rest(project2, 'GET', '/anything', { token: userA.access_token })
    expect(r.status).toBe(401)
  })

  it('rotates refresh tokens and detects reuse', async () => {
    const authUrl = `/v1/projects/${project.id}/auth/token`
    const h = { apikey: project.anon_key }
    const first = await call('POST', authUrl, { body: { grant_type: 'refresh_token', refresh_token: userB.refresh_token }, headers: h })
    expect(first.status).toBe(200)
    const reuse = await call('POST', authUrl, { body: { grant_type: 'refresh_token', refresh_token: userB.refresh_token }, headers: h })
    expect(reuse.status).toBe(401)
    // the whole token family is revoked after reuse
    const second = await call('POST', authUrl, { body: { grant_type: 'refresh_token', refresh_token: first.body.refresh_token }, headers: h })
    expect(second.status).toBe(401)
    const relogin = await call('POST', authUrl, { body: { grant_type: 'password', email: 'b@example.com', password: 'secret123' }, headers: h })
    userB = relogin.body
  })

  // ─── Row Level Security ────────────────────────────────────────────────────

  it('enforces RLS per user', async () => {
    const ins = await rest(project, 'POST', '/todos', { token: userA.access_token, body: { title: 'A1', meta: { tags: ['x'] } } })
    expect(ins.status, JSON.stringify(ins.body)).toBe(201)
    expect(ins.body.user_id).toBe(userA.user.id)
    expect(ins.body.meta).toEqual({ tags: ['x'] })

    await rest(project, 'POST', '/todos', { token: userA.access_token, body: [{ title: 'A2' }, { title: 'A3', done: true }] })
    await rest(project, 'POST', '/todos', { token: userB.access_token, body: { title: 'B1' } })

    const asA = await rest(project, 'GET', '/todos?order=id', { token: userA.access_token })
    expect(asA.body.map((t: any) => t.title)).toEqual(['A1', 'A2', 'A3'])

    const asB = await rest(project, 'GET', '/todos', { token: userB.access_token })
    expect(asB.body.map((t: any) => t.title)).toEqual(['B1'])

    const anon = await rest(project, 'GET', '/todos')
    expect(anon.body).toEqual([])

    // B cannot insert rows owned by A
    const spoof = await rest(project, 'POST', '/todos', { token: userB.access_token, body: { title: 'x', user_id: userA.user.id } })
    expect(spoof.status).toBe(403)

    // B cannot update A's rows (silently matches nothing)
    const upd = await rest(project, 'PATCH', '/todos?title=eq.A1', { token: userB.access_token, body: { done: true } })
    expect(upd.body).toEqual([])

    const service = await rest(project, 'GET', '/todos', { key: project.service_role_key })
    expect(service.body).toHaveLength(4)
  })

  // ─── Query features ────────────────────────────────────────────────────────

  it('supports filters, ordering, count and single', async () => {
    const k = { key: project.service_role_key }
    expect((await rest(project, 'GET', '/todos?done=eq.true', k)).body.map((t: any) => t.title)).toEqual(['A3'])
    expect((await rest(project, 'GET', '/todos?title=in.(A1,B1)&order=title.desc', k)).body.map((t: any) => t.title)).toEqual(['B1', 'A1'])
    expect((await rest(project, 'GET', '/todos?or=(title.eq.A2,done.is.true)&order=id', k)).body.map((t: any) => t.title)).toEqual(['A2', 'A3'])
    expect((await rest(project, 'GET', '/todos?title=not.like.A*', k)).body.map((t: any) => t.title)).toEqual(['B1'])
    expect((await rest(project, 'GET', '/posts?tags=cs.{b}&select=title&order=id', k)).body).toEqual([{ title: 'Hello' }, { title: 'World' }])

    const counted = await rest(project, 'GET', '/todos?limit=2&offset=1&order=id', { ...k, headers: { prefer: 'count=exact' } })
    expect(counted.body).toHaveLength(2)
    expect(counted.headers.get('content-range')).toBe('1-2/4')

    const single = await rest(project, 'GET', '/posts?id=eq.1&single=true', k)
    expect(single.body.title).toBe('Hello')
    const notSingle = await rest(project, 'GET', '/posts?single=true', k)
    expect(notSingle.status).toBe(406)

    const badCol = await rest(project, 'GET', '/posts?nope=eq.1', k)
    expect(badCol.status).toBe(400)
    const badType = await rest(project, 'GET', '/posts?id=eq.abc', k)
    expect(badType.status).toBe(400)
    expect((await rest(project, 'GET', '/missing_table', k)).status).toBe(404)
  })

  it('embeds related rows through foreign keys', async () => {
    const r = await rest(project, 'GET', '/posts?select=title,comments(body)&order=id&limit=2')
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toEqual([
      { title: 'Hello', comments: [{ body: 'c1' }, { body: 'c2' }] },
      { title: 'World', comments: [{ body: 'c3' }] },
    ])
    const back = await rest(project, 'GET', '/comments?select=body,post:posts(title)&id=eq.3')
    expect(back.body).toEqual([{ body: 'c3', post: { title: 'World' } }])
  })

  it('supports upsert, update, delete and return preferences', async () => {
    const k = { key: project.service_role_key }
    const up = await rest(project, 'POST', '/posts', { ...k, body: [{ id: 1, title: 'Hello v2' }, { id: 10, title: 'Ten' }], headers: { prefer: 'resolution=merge-duplicates' } })
    expect(up.status, JSON.stringify(up.body)).toBe(201)
    expect(up.body.map((p: any) => p.title)).toEqual(['Hello v2', 'Ten'])

    const minimal = await rest(project, 'POST', '/posts', { ...k, body: { title: 'quiet' }, headers: { prefer: 'return=minimal' } })
    expect(minimal.status).toBe(201)
    expect(minimal.body).toBeNull()

    expect((await rest(project, 'PATCH', '/posts', { ...k, body: { title: 'x' } })).status).toBe(400) // no filters
    const patched = await rest(project, 'PATCH', '/posts?id=eq.10', { ...k, body: { title: 'TEN' } })
    expect(patched.body[0].title).toBe('TEN')

    const del = await rest(project, 'DELETE', '/posts?id=eq.10', k)
    expect(del.body).toEqual({ count: 1 })
    expect((await rest(project, 'DELETE', '/posts', k)).status).toBe(400)
  })

  it('calls Postgres functions over RPC with the caller identity', async () => {
    expect((await rest(project, 'POST', '/rpc/add', { body: { a: 2, b: 3 } })).body).toBe(5)
    const set = await rest(project, 'POST', '/rpc/posts_with_tag', { body: { tag: 'b' } })
    expect(set.body.map((p: any) => p.title).sort()).toEqual(['Hello v2', 'World'])
    expect((await rest(project, 'POST', '/rpc/whoami', { body: {} })).body).toBe('nobody')
    expect((await rest(project, 'POST', '/rpc/whoami', { body: {}, token: userA.access_token })).body).toBe(userA.user.id)
    expect((await rest(project, 'POST', '/rpc/nope', { body: {} })).status).toBe(404)
  })

  it('accepts custom API keys and revokes them', async () => {
    const created = await platform('POST', `/platform/projects/${project.id}/api-keys`, { name: 'backend', role: 'service_role' })
    expect(created.body.key).toMatch(/^lb_sk_/)
    const r = await rest(project, 'GET', '/todos', { key: created.body.key })
    expect(r.body).toHaveLength(4)
    await platform('DELETE', `/platform/projects/${project.id}/api-keys/${created.body.id}`)
    expect((await rest(project, 'GET', '/todos', { key: created.body.key })).status).toBe(401)
  })

  // ─── Dashboard admin endpoints ─────────────────────────────────────────────

  it('manages tables, columns and policies from the dashboard', async () => {
    const base = `/platform/projects/${project.id}`
    const t = await platform('POST', `${base}/tables`, {
      name: 'notes',
      columns: [
        { name: 'id', type: 'uuid', primary_key: true, nullable: false, default: 'gen_random_uuid()' },
        { name: 'body', type: 'text' },
        { name: 'owner', type: 'uuid', default: 'auth.uid()' },
      ],
      enable_rls: true,
    })
    expect(t.status, JSON.stringify(t.body)).toBe(201)

    const col = await platform('POST', `${base}/tables/notes/columns`, { name: 'pinned', type: 'boolean', nullable: false, default: 'false' })
    expect(col.status).toBe(201)

    const pol = await platform('POST', `${base}/policies`, {
      table: 'notes', name: 'read all', command: 'SELECT', roles: ['anon', 'authenticated'], using: 'true',
    })
    expect(pol.status, JSON.stringify(pol.body)).toBe(201)

    const tables = await platform('GET', `${base}/tables`)
    const notes = tables.body.find((x: any) => x.name === 'notes')
    expect(notes.rls_enabled).toBe(true)
    expect(notes.columns.map((c: any) => c.name)).toEqual(['id', 'body', 'owner', 'pinned'])

    const detail = await platform('GET', `${base}/tables/notes`)
    expect(detail.body.policies[0]).toMatchObject({ name: 'read all', command: 'SELECT', roles: ['anon', 'authenticated'] })

    const policies = await platform('GET', `${base}/policies`)
    expect(policies.body.policies.length).toBeGreaterThanOrEqual(5)

    await platform('DELETE', `${base}/policies/notes/read%20all`)
    await platform('PATCH', `${base}/tables/notes`, { rls_enabled: false })
    expect((await platform('GET', `${base}/tables/notes`)).body.rls_enabled).toBe(false)

    expect((await platform('DELETE', `${base}/tables/notes`)).status).toBe(200)

    // The dashboard can use the REST API with its platform token
    const asOwner = await call('GET', `/v1/projects/${project.id}/rest/v1/todos`, { headers: { authorization: `Bearer ${platformToken}` } })
    expect(asOwner.body).toHaveLength(4)

    // …but not on a project it does not own
    const otherOwner = await call('POST', '/platform/auth/register', { body: { email: `x-${Date.now()}@example.com`, password: 'password123' } })
    const foreign = await call('GET', `/v1/projects/${project.id}/rest/v1/todos`, { headers: { authorization: `Bearer ${otherOwner.body.token}` } })
    expect(foreign.status).toBe(403)
    const foreignAdmin = await call('GET', `/platform/projects/${project.id}/tables`, { headers: { authorization: `Bearer ${otherOwner.body.token}` } })
    expect(foreignAdmin.status).toBe(404)
  })

  it('manages users through the admin API', async () => {
    const h = { authorization: `Bearer ${platformToken}` }
    const authUrl = `/v1/projects/${project.id}/auth/admin/users`
    const created = await call('POST', authUrl, { body: { email: 'c@example.com', password: 'secret123' }, headers: h })
    expect(created.status).toBe(201)
    userC = created.body

    const list = await call('GET', `${authUrl}?search=example`, { headers: h })
    expect(list.body.total).toBe(3)

    const ban = await call('PUT', `${authUrl}/${userC.id}`, { body: { ban_duration: '1 hour' }, headers: h })
    expect(ban.body.banned_until).toBeTruthy()
    const login = await call('POST', `/v1/projects/${project.id}/auth/token`, {
      body: { grant_type: 'password', email: 'c@example.com', password: 'secret123' }, headers: { apikey: project.anon_key },
    })
    expect(login.status).toBe(403)

    // anon key may not use the admin API
    expect((await call('GET', authUrl, { headers: { apikey: project.anon_key } })).status).toBe(403)

    expect((await call('DELETE', `${authUrl}/${userC.id}`, { headers: h })).status).toBe(200)
  })

  it('confirms emails and recovers passwords', async () => {
    await platform('PATCH', `/platform/projects/${project.id}`, {
      auth_settings: { email_confirm_required: true, site_url: 'http://app.example.com' },
    })
    const authUrl = `/v1/projects/${project.id}/auth`
    const h = { apikey: project.anon_key }

    const signup = await call('POST', `${authUrl}/signup`, { body: { email: 'd@example.com', password: 'secret123' }, headers: h })
    expect(signup.status).toBe(201)
    expect(signup.body.session).toBeNull()

    const early = await call('POST', `${authUrl}/token`, { body: { grant_type: 'password', email: 'd@example.com', password: 'secret123' }, headers: h })
    expect(early.status).toBe(403)

    const mail = sentEmails.find(m => m.to === 'd@example.com')!
    const link = new URL(mail.html.match(/href="([^"]+)"/)![1].replace(/&amp;/g, '&'))
    const verify = await call('GET', link.pathname + link.search)
    expect(verify.status).toBe(303)
    const loc = new URL(verify.headers.get('location')!)
    expect(loc.origin).toBe('http://app.example.com')
    expect(new URLSearchParams(loc.hash.slice(1)).get('access_token')).toBeTruthy()

    // the link only works once
    expect(new URLSearchParams(new URL((await call('GET', link.pathname + link.search)).headers.get('location')!).hash.slice(1)).get('error')).toBe('invalid_token')

    const ok = await call('POST', `${authUrl}/token`, { body: { grant_type: 'password', email: 'd@example.com', password: 'secret123' }, headers: h })
    expect(ok.status).toBe(200)

    // recovery
    await call('POST', `${authUrl}/recover`, { body: { email: 'd@example.com' }, headers: h })
    const rmail = sentEmails.filter(m => m.to === 'd@example.com').pop()!
    const token = new URL(rmail.html.match(/href="([^"]+)"/)![1].replace(/&amp;/g, '&')).searchParams.get('token')!
    const session = await call('POST', `${authUrl}/verify`, { body: { type: 'recovery', token }, headers: h })
    expect(session.status).toBe(200)
    const changed = await call('PUT', `${authUrl}/user`, { body: { password: 'newsecret1' }, headers: { ...h, authorization: `Bearer ${session.body.access_token}` } })
    expect(changed.status).toBe(200)
    const relog = await call('POST', `${authUrl}/token`, { body: { grant_type: 'password', email: 'd@example.com', password: 'newsecret1' }, headers: h })
    expect(relog.status).toBe(200)

    await platform('PATCH', `/platform/projects/${project.id}`, { auth_settings: { email_confirm_required: false, disable_signup: true } })
    const blocked = await call('POST', `${authUrl}/signup`, { body: { email: 'e@example.com', password: 'secret123' }, headers: h })
    expect(blocked.status).toBe(403)
    await platform('PATCH', `/platform/projects/${project.id}`, { auth_settings: { disable_signup: false } })
  })

  // ─── Storage ───────────────────────────────────────────────────────────────

  it('stores, lists, signs and protects files', async () => {
    const s = `/v1/projects/${project.id}/storage`
    const svc = { apikey: project.service_role_key }
    const asA = { apikey: project.anon_key, authorization: `Bearer ${userA.access_token}` }
    const asB = { apikey: project.anon_key, authorization: `Bearer ${userB.access_token}` }

    expect((await call('POST', `${s}/buckets`, { body: { name: 'avatars' }, headers: { apikey: project.anon_key } })).status).toBe(403)
    expect((await call('POST', `${s}/buckets`, { body: { name: 'avatars' }, headers: svc })).status).toBe(201)
    expect((await call('POST', `${s}/buckets`, { body: { name: 'public-assets', public: true }, headers: svc })).status).toBe(201)
    expect((await call('POST', `${s}/buckets`, { body: { name: 'public' }, headers: svc })).status).toBe(422)

    // raw upload as user A
    const up = await call('POST', `${s}/object/avatars/users/a/hello.txt`, { raw: 'hello world', headers: { ...asA, 'content-type': 'text/plain' } })
    expect(up.status, JSON.stringify(up.body)).toBe(201)
    expect(up.body.owner_id).toBe(userA.user.id)

    // multipart upload
    const form = new FormData()
    form.append('file', new Blob(['{"a":1}'], { type: 'application/json' }), 'data.json')
    const mp = await fetch(`${base}${s}/object/avatars/users/a/data.json`, { method: 'POST', headers: asA, body: form })
    expect(mp.status).toBe(201)

    // duplicates need x-upsert
    expect((await call('POST', `${s}/object/avatars/users/a/hello.txt`, { raw: 'again', headers: asA })).status).toBe(409)
    expect((await call('POST', `${s}/object/avatars/users/a/hello.txt`, { raw: 'hello again', headers: { ...asA, 'x-upsert': 'true', 'content-type': 'text/plain' } })).status).toBe(200)

    const dl = await fetch(`${base}${s}/object/avatars/users/a/hello.txt`, { headers: asB })
    expect(await dl.text()).toBe('hello again')
    expect(dl.headers.get('content-type')).toContain('text/plain')

    // anon cannot read private buckets
    expect((await call('GET', `${s}/object/avatars/users/a/hello.txt`, { headers: { apikey: project.anon_key } })).status).toBe(404)
    // B cannot delete A's object
    expect((await call('DELETE', `${s}/object/avatars/users/a/hello.txt`, { headers: asB })).status).toBe(403)

    const list = await call('GET', `${s}/list/avatars?prefix=users`, { headers: asA })
    expect(list.body.folders).toEqual(['a'])
    const inner = await call('GET', `${s}/list/avatars?prefix=users/a`, { headers: asA })
    expect(inner.body.objects.map((o: any) => o.name)).toEqual(['users/a/data.json', 'users/a/hello.txt'])

    const signed = await call('POST', `${s}/object/sign/avatars/users/a/hello.txt`, { body: { expiresIn: 60 }, headers: asA })
    expect(signed.status).toBe(200)
    const viaSigned = await fetch(`${base}${signed.body.signedURL}`)
    expect(await viaSigned.text()).toBe('hello again')
    const tampered = await fetch(`${base}${signed.body.signedURL.replace('hello.txt', 'data.json')}`)
    expect(tampered.status).toBe(401)

    // public bucket without any key
    await call('POST', `${s}/object/public-assets/logo.png`, { raw: 'PNGDATA', headers: { ...svc, 'content-type': 'image/png' } })
    const pub = await fetch(`${base}${s}/object/public/public-assets/logo.png`)
    expect(pub.status).toBe(200)
    expect(await pub.text()).toBe('PNGDATA')
    expect((await fetch(`${base}${s}/object/public/avatars/users/a/hello.txt`)).status).toBe(404)

    const moved = await call('POST', `${s}/object/move`, { body: { bucketId: 'avatars', sourceKey: 'users/a/hello.txt', destinationKey: 'users/a/renamed.txt' }, headers: asA })
    expect(moved.status).toBe(200)

    expect((await call('DELETE', `${s}/object/avatars/users/a/renamed.txt`, { headers: asA })).status).toBe(200)
    expect((await call('DELETE', `${s}/buckets/avatars`, { headers: svc })).status).toBe(200)
  })

  // ─── Realtime ──────────────────────────────────────────────────────────────

  it('streams changes with RLS applied', async () => {
    const r = await platform('PATCH', `/platform/projects/${project.id}/tables/todos`, { realtime_enabled: true })
    expect(r.status).toBe(200)

    const wsBase = base.replace('http', 'ws') + `/realtime/v1/websocket?project_id=${project.id}&apikey=${project.anon_key}`
    const open = (token?: string) => new Promise<{ ws: WebSocket; messages: any[] }>((resolve, reject) => {
      const ws = new WebSocket(token ? `${wsBase}&token=${token}` : wsBase)
      const messages: any[] = []
      ws.on('message', d => messages.push(JSON.parse(d.toString())))
      ws.on('open', () => resolve({ ws, messages }))
      ws.on('error', reject)
    })

    const a = await open(userA.access_token)
    const b = await open(userB.access_token)
    for (const c of [a, b]) c.ws.send(JSON.stringify({ type: 'subscribe', id: 'todos', table: 'todos', event: '*' }))
    await new Promise(r => setTimeout(r, 200))

    await rest(project, 'POST', '/todos', { token: userA.access_token, body: { title: 'live' } })
    await new Promise(r => setTimeout(r, 800))

    const aChange = a.messages.find(m => m.type === 'change')
    expect(aChange?.payload).toMatchObject({ table: 'todos', type: 'INSERT', schema: 'public', new_record: { title: 'live' } })
    expect(b.messages.find(m => m.type === 'change')).toBeUndefined()

    // bad credentials are refused at the handshake
    const refused = await new Promise<boolean>(resolve => {
      const ws = new WebSocket(`${base.replace('http', 'ws')}/realtime/v1/websocket?project_id=${project.id}&apikey=bad`)
      ws.on('error', () => resolve(true))
      ws.on('open', () => resolve(false))
    })
    expect(refused).toBe(true)

    a.ws.close()
    b.ws.close()
  })

  // ─── Observability & lifecycle ─────────────────────────────────────────────

  it('records request logs and overview stats', async () => {
    await new Promise(r => setTimeout(r, 200))
    const logs = await platform('GET', `/platform/projects/${project.id}/logs?limit=500`)
    expect(logs.body.total).toBeGreaterThan(10)
    expect(logs.body.logs.some((l: any) => l.status === 401)).toBe(true)
    expect(logs.body.logs.every((l: any) => !l.path.includes(project.anon_key))).toBe(true)

    const errors = await platform('GET', `/platform/projects/${project.id}/logs?status=error`)
    expect(errors.body.logs.every((l: any) => l.status >= 400)).toBe(true)

    const overview = await platform('GET', `/platform/projects/${project.id}/overview`)
    expect(overview.body.database.tables).toBeGreaterThanOrEqual(3)
    expect(overview.body.auth.total).toBeGreaterThanOrEqual(2)
    expect(overview.body.requests.hourly).toHaveLength(24)
  })

  // ─── Secret encryption ─────────────────────────────────────────────────────

  it('stores project database passwords encrypted and works with them', async () => {
    const info = await platform('GET', `/platform/projects/${project.id}/database`)
    const stored = (await pool.query('SELECT db_password FROM projects WHERE id = $1', [project.id])).rows[0].db_password
    expect(stored).toMatch(/^enc:v1:/)
    expect(stored).not.toContain(info.body.password)

    // Postgres only ever received a SCRAM verifier, never the password itself
    const role = await pool.query('SELECT rolpassword FROM pg_authid WHERE rolname = $1', [info.body.user])
    expect(role.rows[0].rolpassword).toMatch(/^SCRAM-SHA-256\$4096:/)

    // The decrypted password logs in, and the dashboard's owner connection still works
    const c = new pg.Client({ connectionString: dbUrl.replace(/\/\/[^@]+@/, `//${info.body.user}:${info.body.password}@`) })
    await c.connect()
    await c.end()
    const viaEditor = await platform('POST', `/platform/projects/${project.id}/sql`, { query: 'select current_user as u' })
    expect(viaEditor.body.rows[0].u).toBe(info.body.user)
  })

  it('encrypts legacy plaintext passwords at startup', async () => {
    const { reconcileProjects } = await import('../src/projects/provisioning.js')
    const { invalidateProjectCache } = await import('../src/middleware/resolveProject.js')
    const legacy = 'legacy-plaintext-password-123'
    const owner = `${project.db_schema}_owner`
    await pool.query(`ALTER ROLE "${owner}" PASSWORD '${legacy}'`)
    await pool.query('UPDATE projects SET db_password = $1 WHERE id = $2', [legacy, project.id])
    invalidateProjectCache(project.id)

    // Plaintext rows still work until the next startup…
    expect((await platform('POST', `/platform/projects/${project.id}/sql`, { query: 'select 1 as x' })).body.rows[0].x).toBe(1)

    await reconcileProjects()
    invalidateProjectCache(project.id)
    const stored = (await pool.query('SELECT db_password FROM projects WHERE id = $1', [project.id])).rows[0].db_password
    expect(stored).toMatch(/^enc:v1:/)
    const info = await platform('GET', `/platform/projects/${project.id}/database`)
    expect(info.body.password).toBe(legacy)
    expect((await platform('POST', `/platform/projects/${project.id}/sql`, { query: 'select 2 as x' })).body.rows[0].x).toBe(2)
  })

  // ─── Dashboard cookie sessions ─────────────────────────────────────────────

  it('signs the dashboard in with an HttpOnly session cookie', async () => {
    const DASH = 'http://localhost:3000'
    const email = `cookie-${Date.now()}@example.com`
    const reg = await call('POST', '/platform/auth/register', { body: { email, password: 'password123' }, headers: { origin: DASH } })
    expect(reg.status).toBe(201)
    const setCookie = reg.headers.get('set-cookie') ?? ''
    expect(setCookie).toMatch(/^lb_session=[^;]+/)
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/SameSite=Lax/i)
    expect(setCookie).toMatch(/Path=\/platform/i)
    const cookie = setCookie.split(';')[0]

    // The cookie alone authenticates reads
    const me = await call('GET', '/platform/auth/me', { headers: { cookie } })
    expect(me.body.email).toBe(email)
    expect(me.body.session_version).toBeUndefined()

    // CSRF: cookie-authenticated writes need a dashboard Origin
    const noOrigin = await call('POST', '/platform/projects', { body: { name: 'x' }, headers: { cookie } })
    expect(noOrigin.status).toBe(403)
    const evil = await call('POST', '/platform/projects', { body: { name: 'x' }, headers: { cookie, origin: 'https://evil.example' } })
    expect(evil.status).toBe(403)
    const ok = await call('POST', '/platform/projects', { body: { name: 'cookie project' }, headers: { cookie, origin: DASH } })
    expect(ok.status).toBe(201)
    // A foreign origin cannot even log in through the browser
    const evilLogin = await call('POST', '/platform/auth/login', { body: { email, password: 'password123' }, headers: { origin: 'https://evil.example' } })
    expect(evilLogin.status).toBe(403)

    // CORS: credentials are allowed for the dashboard origin only
    const pre = await fetch(`${base}/platform/projects`, { method: 'OPTIONS', headers: { origin: DASH, 'access-control-request-method': 'POST' } })
    expect(pre.headers.get('access-control-allow-origin')).toBe(DASH)
    expect(pre.headers.get('access-control-allow-credentials')).toBe('true')
    const preEvil = await fetch(`${base}/platform/projects`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })
    expect(preEvil.headers.get('access-control-allow-origin')).toBeNull()

    // The session cookie is never accepted by the project APIs
    const v1 = await call('GET', `/v1/projects/${ok.body.id}/rest/v1/`, { headers: { cookie } })
    expect(v1.status).toBe(401)

    // Local logout clears the cookie
    const out = await call('POST', '/platform/auth/logout', { body: {}, headers: { cookie, origin: DASH } })
    expect(out.status).toBe(204)
    expect(out.headers.get('set-cookie')).toMatch(/lb_session=;.*Expires=Thu, 01 Jan 1970/i)

    await call('DELETE', `/platform/projects/${ok.body.id}`, { headers: { cookie, origin: DASH } })
  })

  it('revokes sessions on sign-out everywhere and password change', async () => {
    const DASH = 'http://localhost:3000'
    const email = `revoke-${Date.now()}@example.com`
    const reg = await call('POST', '/platform/auth/register', { body: { email, password: 'password123' } })
    const own = await call('POST', '/platform/projects', { body: { name: 'revoke' }, headers: { authorization: `Bearer ${reg.body.token}` } })
    const login = await call('POST', '/platform/auth/login', { body: { email, password: 'password123' }, headers: { origin: DASH } })
    const cookieA = login.headers.get('set-cookie')!.split(';')[0]
    const tokenB = reg.body.token
    const authed = (h: Record<string, string>) => call('GET', '/platform/auth/me', { headers: h })
    expect((await authed({ cookie: cookieA })).status).toBe(200)
    expect((await authed({ authorization: `Bearer ${tokenB}` })).status).toBe(200)

    // Changing the password keeps the current session (fresh cookie) and revokes the rest
    const changed = await call('POST', '/platform/auth/password', {
      body: { current_password: 'password123', new_password: 'password456' }, headers: { cookie: cookieA, origin: DASH },
    })
    expect(changed.status).toBe(200)
    const cookieA2 = changed.headers.get('set-cookie')!.split(';')[0]
    expect((await authed({ cookie: cookieA2 })).status).toBe(200)
    expect((await authed({ cookie: cookieA })).status).toBe(401)
    expect((await authed({ authorization: `Bearer ${tokenB}` })).status).toBe(401)
    // …including on the project APIs, where a platform token acts as the owner
    const v1 = await call('GET', `/v1/projects/${own.body.id}/rest/v1/`, { headers: { authorization: `Bearer ${tokenB}` } })
    expect(v1.status).toBe(401)

    // Sign out everywhere
    const login2 = await call('POST', '/platform/auth/login', { body: { email, password: 'password456' } })
    const out = await call('POST', '/platform/auth/logout', { body: { scope: 'global' }, headers: { cookie: cookieA2, origin: DASH } })
    expect(out.status).toBe(204)
    expect((await authed({ cookie: cookieA2 })).status).toBe(401)
    expect((await authed({ authorization: `Bearer ${login2.body.token}` })).status).toBe(401)

    const fresh = await call('POST', '/platform/auth/login', { body: { email, password: 'password456' } })
    await call('DELETE', `/platform/projects/${own.body.id}`, { headers: { authorization: `Bearer ${fresh.body.token}` } })
  })

  it('exposes and resets direct database credentials', async () => {
    const info = await platform('GET', `/platform/projects/${project.id}/database`)
    const c = new pg.Client({ connectionString: dbUrl.replace(/\/\/[^@]+@/, `//${info.body.user}:${info.body.password}@`) })
    await c.connect()
    const r = await c.query('SELECT count(*)::int AS n FROM todos')
    expect(r.rows[0].n).toBe(5)
    await c.end()

    const reset = await platform('POST', `/platform/projects/${project.id}/database/reset-password`)
    expect(reset.body.password).not.toBe(info.body.password)
    const stale = new pg.Client({ connectionString: dbUrl.replace(/\/\/[^@]+@/, `//${info.body.user}:${info.body.password}@`) })
    await expect(stale.connect()).rejects.toThrow()
  })

  it('deletes a project with its schema and roles', async () => {
    const schema = project2.db_schema
    expect((await platform('DELETE', `/platform/projects/${project2.id}`)).status).toBe(200)
    project2 = null
    const left = await pool.query(
      `SELECT (SELECT count(*)::int FROM pg_namespace WHERE nspname = $1) AS schemas,
              (SELECT count(*)::int FROM pg_roles WHERE rolname LIKE $1 || '%') AS roles`,
      [schema]
    )
    expect(left.rows[0]).toEqual({ schemas: 0, roles: 0 })
  })
})
