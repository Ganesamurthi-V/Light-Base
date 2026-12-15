# Lightbase

A self-hosted Backend-as-a-Service built on PostgreSQL. Create a project in the dashboard and you get:

- **A Postgres database:** an isolated schema with its own roles, a direct connection string, a SQL editor and a visual table editor.
- **An instant REST API:** PostgREST-style CRUD for every table, plus filters, ordering, pagination, counts, upserts, foreign-key embedding and RPC for your SQL functions.
- **Row level security:** real Postgres policies, with `auth.uid()`, `auth.role()` and `auth.jwt()` available inside them.
- **Auth:** email/password sign-up, JWT sessions with rotating refresh tokens, email confirmation, password recovery, bans and admin user management.
- **Storage:** public and private buckets, signed URLs, size and MIME limits, and per-user ownership. Files go to the local disk or any S3-compatible service.
- **Realtime:** INSERT/UPDATE/DELETE events over WebSocket. Delivery is RLS-aware: a client receives only rows it is allowed to select.
- **Observability:** request logs, usage overview, and custom revocable API keys.
- **A TypeScript SDK** (`@lightbase/sdk`) with an API close to `supabase-js`.

```
apps/
  api/        Express + TypeScript API (platform, REST, auth, storage, realtime)
  dashboard/  Next.js 14 dashboard
  sdk/        Client SDK
packages/
  core/       Shared types and errors
infrastructure/nginx/  Optional reverse proxy config
```

## Quick start (Docker)

```bash
cp .env.example .env
# set at least:
#   POSTGRES_PASSWORD=<anything>
#   S3_SECRET_KEY=<anything>
#   JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
docker compose up -d --build
```

| Service   | URL                                   |
|-----------|---------------------------------------|
| Dashboard | http://localhost:3000                 |
| API       | http://localhost:3001                 |
| Postgres  | localhost:5432 (per-project logins)   |

Open the dashboard and register. **The first account becomes the admin.** Set `PLATFORM_ALLOW_SIGNUP=false` afterwards to close sign-ups, or pre-seed an admin with `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD`.

The dashboard bundle has the API URL baked in at build time (`API_PUBLIC_URL`, passed as the `NEXT_PUBLIC_API_URL` build arg). For a single origin, run `docker compose --profile proxy up -d`: nginx then serves everything on `:8080`. Build the dashboard with `API_PUBLIC_URL=http://<host>:8080` and set `DASHBOARD_URL=http://<host>:8080`, so the platform API accepts sign-ins from that origin.

## Local development

Requirements: Node 20+, pnpm 10, and PostgreSQL 14+ with a user that has `CREATEROLE`.

```bash
pnpm install
cp .env.example .env        # set DATABASE_URL and JWT_SECRET
pnpm --filter @lightbase/core build
pnpm --filter @lightbase/api dev        # http://localhost:3001 (runs migrations on start)
pnpm --filter @lightbase/dashboard dev  # http://localhost:3000
```

By default, storage uses the local disk (`STORAGE_DRIVER=local`, `./data/storage`). Set `STORAGE_DRIVER=s3` and the `STORAGE_*` variables to use AWS S3, Cloudflare R2, SeaweedFS or any other S3-compatible service. Docker compose bundles SeaweedFS for this. Without `RESEND_API_KEY`, confirmation and recovery links are printed to the API log.

## How isolation works

Every project gets its own schema, `proj_<id>`, and four Postgres roles:

| Role                    | Purpose |
|-------------------------|---------|
| `proj_<id>_owner`       | Owns the schema. Used for the SQL editor, DDL, the service key and direct connections (password shown in Settings) |
| `proj_<id>_anon`        | What requests with the anon key run as |
| `proj_<id>_authenticated` | What requests with a user's access token run as |
| `proj_<id>_authenticator` | Login role for API connection pools. It switches to anon or authenticated per request with `SET LOCAL ROLE` |

Each REST request runs in a transaction, as the right role, with these set:

- the JWT claims (`request.jwt.claims`)
- `search_path`
- a statement timeout

That means RLS policies, grants and `auth.uid()` behave as they do in Postgres itself. A project's roles cannot see other projects' schemas or the platform tables. `public` is locked down too.

## Security notes

- **Stored database passwords are encrypted.** The owner role's password is kept in the platform database as AES-256-GCM ciphertext (`enc:v1:…`), keyed from `ENCRYPTION_KEY` (or `JWT_SECRET` when unset). Postgres only ever receives a SCRAM-SHA-256 verifier, so the plaintext never appears in `pg_authid` or statement logs. Plaintext values from older installs are encrypted on startup.
- **Dashboard sessions use cookies.** Signing in sets an `HttpOnly` cookie, `lb_session`, scoped to `/platform`. JavaScript never sees the token. Writes that use the cookie must come from an origin listed in `DASHBOARD_URL`, which blocks CSRF. Changing your password or choosing *Sign out everywhere* revokes every other session.
- Scripts can still use `Authorization: Bearer <token>` with the token returned by `/platform/auth/login`. The cookie is never accepted on `/v1`.

## API

Base URL: `http://<api>/v1/projects/<project_id>`. Every request carries an `apikey` header (or the `?apikey=` query parameter): the anon key, the service key, or a custom key. Signed-in users also send `Authorization: Bearer <access_token>`.

### REST — `/rest/v1`

```
GET    /rest/v1/todos?select=id,title,owner:profiles(name)&done=eq.false&order=id.desc&limit=10
POST   /rest/v1/todos                     body: object or array    Prefer: return=representation
POST   /rest/v1/todos?on_conflict=id      Prefer: resolution=merge-duplicates   (upsert)
PATCH  /rest/v1/todos?id=eq.1
DELETE /rest/v1/todos?id=eq.1
POST   /rest/v1/rpc/my_function           body: named arguments
```

- **Filter operators:** `eq neq gt gte lt lte like ilike is in cs cd`, plus `not.<op>`. Combine them with `or=(a.eq.1,b.gt.2)` and `and=(…)`.
- **Count:** `Prefer: count=exact` returns `Content-Range`.
- **Single object:** `Accept: application/vnd.pgrst.object+json` returns one object. It answers 406 if the result is not exactly one row.

### Auth — `/auth`

| Endpoint | |
|---|---|
| `POST /signup` | `{ email, password, data? }` |
| `POST /token?grant_type=password` | `{ email, password }` |
| `POST /token?grant_type=refresh_token` | `{ refresh_token }` (rotating; reuse revokes the family) |
| `GET/PUT /user` | Current user / update email, password, metadata |
| `POST /logout` | Body `{ "scope": "global" }` signs out everywhere |
| `POST /recover`, `POST /resend`, `POST /verify`, `GET /verify` | Email flows |
| `/admin/users` | List, create, update (ban, confirm, metadata) and delete. Service role only |

### Storage — `/storage`

- **Buckets:** `GET|POST /buckets`, `PUT|DELETE /buckets/:id`, `POST /buckets/:id/empty`
- **Objects:**
  - Upload: `POST|PUT /object/:bucket/<path>` (multipart `file` or a raw body; `x-upsert: true`)
  - Download: `GET /object/:bucket/<path>`
  - Delete: `DELETE /object/:bucket/<path>`
  - List: `POST /list/:bucket` `{ prefix }`
  - Move: `POST /object/move`
- **Signed and public URLs:**
  - Create a signed URL: `POST /object/sign/:bucket/<path>` `{ expiresIn }`
  - Fetch a public file: `GET /object/public/:bucket/<path>`
- **Access:**
  - The service role can do anything.
  - Authenticated users can read every object, create new ones, and change or delete their own.
  - Anon requests can read public buckets only.

### Realtime

`ws://<api>/realtime/v1/websocket?project_id=<id>&apikey=<key>[&token=<access_token>]`

```jsonc
→ { "type": "subscribe", "id": "1", "table": "todos", "event": "*", "filter": "done=eq.false" }
← { "type": "change", "ids": ["1"], "payload": { "table": "todos", "type": "INSERT", "new_record": {…}, "old_record": null } }
```

Turn realtime on per table in the dashboard (Realtime or Table Editor → Structure).

## SDK

```ts
import { createClient } from '@lightbase/sdk'

const lb = createClient('http://localhost:3001', ANON_KEY, { projectId: PROJECT_ID })

await lb.auth.signUp({ email, password })
await lb.auth.signInWithPassword({ email, password })

const { data, error, count } = await lb.from('todos')
  .select('id, title, owner:profiles(name)', { count: 'exact' })
  .eq('done', false).order('id', { ascending: false }).range(0, 9)

await lb.from('todos').insert({ title: 'Ship it' }).select().single()
await lb.rpc('add_numbers', { a: 1, b: 2 })

await lb.storage.from('avatars').upload('me.png', file, { upsert: true })

lb.channel('todos')
  .on('postgres_changes', { event: '*', table: 'todos' }, (p) => console.log(p))
  .subscribe()
```

## Testing

```bash
# Unit tests and API integration tests (need a Postgres; default postgres:postgres@127.0.0.1:5432/lightbase_test)
createdb lightbase_test
pnpm --filter @lightbase/api test

# SDK end-to-end tests against a running API
LB_API_URL=http://localhost:3001 pnpm --filter @lightbase/sdk test

pnpm typecheck
```

## Configuration

See [`.env.example`](.env.example) for every variable. The most important ones:

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | — | Superuser or a `CREATEROLE` user |
| `JWT_SECRET` | — | 32+ random characters in production |
| `ENCRYPTION_KEY` | `JWT_SECRET` | Key for secrets stored at rest. Don't change it after first start |
| `DASHBOARD_URL` | `http://localhost:3000` | Dashboard origin(s), comma separated. Used for CORS and the CSRF check |
| `SESSION_COOKIE_SAMESITE` | `lax` | `lax`, `strict` or `none` |
| `SESSION_COOKIE_SECURE` | https → `true` | Secure flag on the session cookie |
| `API_PUBLIC_URL` | `http://localhost:3001` | Used in signed URLs and emails |
| `STORAGE_DRIVER` | `local` | `local` or `s3` |
| `PLATFORM_ALLOW_SIGNUP` | `true` | Allow dashboard registrations |
| `LOG_RETENTION_DAYS` | `7` | Request log retention |

## License

MIT
