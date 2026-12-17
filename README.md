# Lightbase

**Lightbase is a backend you can run yourself.** Instead of writing a server, a database layer, user login and file uploads from scratch, you create a *project* in a web dashboard and Lightbase gives you all of it, ready to use from your app.

It is open source, built on PostgreSQL, and works much like Supabase or Firebase, except it runs on your own computer or server.

---

## Contents

1. [What you get](#what-you-get)
2. [How it fits together](#how-it-fits-together)
3. [Try it in 5 minutes](#try-it-in-5-minutes)
4. [Your first project, step by step](#your-first-project-step-by-step)
5. [Words you will see](#words-you-will-see)
6. [Run it for development](#run-it-for-development)
7. [Using it from your app (SDK)](#using-it-from-your-app-sdk)
8. [API reference](#api-reference)
9. [How projects are kept apart](#how-projects-are-kept-apart)
10. [Security notes](#security-notes)
11. [Settings](#settings)
12. [Troubleshooting](#troubleshooting)
13. [Testing](#testing)
14. [Project layout](#project-layout)

---

## What you get

Every project you create comes with:

| Feature | In plain words |
|---|---|
| **Database** | A real PostgreSQL database for the project, with a visual table editor and a SQL editor in the dashboard. |
| **Instant REST API** | Make a table and you can already read and write it over HTTP. No server code needed. |
| **Row level security (RLS)** | Rules that decide which rows each user may see or change, for example "users only see their own to-dos". |
| **Auth** | Sign up, sign in, email confirmation, password recovery, banning users. |
| **Storage** | Upload and download files (images, PDFs) in public or private buckets. |
| **Realtime** | Your app is told the moment a row is added, changed or deleted, with no refreshing. |
| **Logs and API keys** | See every request, and create keys you can revoke. |
| **TypeScript SDK** | A small library (`@lightbase/sdk`) so your app talks to all of this in a few lines. |

## How it fits together

```
 Your app (website, mobile app)             You, in the browser
        │  uses the SDK or plain HTTP              │
        ▼                                          ▼
 ┌─────────────────────────┐              ┌──────────────────┐
 │  API   (port 3001)      │◀─────────────│ Dashboard (3000) │
 │  REST · Auth · Storage  │              │ manage projects  │
 │  · Realtime             │              └──────────────────┘
 └───────┬────────────┬────┘
         ▼            ▼
   PostgreSQL     File storage
   (your data)    (disk or S3-compatible)
```

- The **dashboard** is where you create projects and look at your data.
- The **API** is what your app talks to.
- **PostgreSQL** stores everything. **Storage** holds uploaded files.

---

## Try it in 5 minutes

The easiest way is Docker, because it starts the database, storage, API and dashboard together.

**You need:** [Docker](https://docs.docker.com/get-docker/) with Docker Compose, and [Node.js](https://nodejs.org/) (only used once, to make a secret).

### 1. Get the code and create your settings file

```bash
git clone https://github.com/Ganesamurthi-V/Light-Base.git
cd Light-Base
cp .env.example .env
```

### 2. Fill in three values in `.env`

Open `.env` in any text editor and set:

| Setting | What to put |
|---|---|
| `POSTGRES_PASSWORD` | Any password you like. |
| `S3_SECRET_KEY` | Any password you like (for the file storage service). |
| `JWT_SECRET` | A long random string. Make one with the command below. |

To make a random secret, run this and paste the output after `JWT_SECRET=`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Also set `ENCRYPTION_KEY` the same way. It protects the database passwords Lightbase stores. Set it once and keep it safe (see [Security notes](#security-notes)).

### 3. Start everything

```bash
docker compose up -d --build
```

The first build takes a few minutes. When it finishes:

| What | Where |
|---|---|
| Dashboard (the website you use) | http://localhost:3000 |
| API (what your app calls) | http://localhost:3001 |
| Postgres (direct database access) | localhost:5432 |

### 4. Create your account

Open http://localhost:3000 and click **Register**. **The first account becomes the administrator.**

Afterwards you can set `PLATFORM_ALLOW_SIGNUP=false` in `.env` so nobody else can register, then run `docker compose up -d` again.

### Stopping and starting

```bash
docker compose stop      # pause, keep your data
docker compose up -d     # start again
docker compose down      # remove containers, keep your data
docker compose down -v   # remove containers AND delete all data
```

---

## Your first project, step by step

Here you make a to-do list backend and use it, without writing any server code.

### 1. Create a project

In the dashboard click **New project**, give it a name, and open it. The **Project API** card shows your **Project URL**, **Project ID** and **anon key**. Keep this tab handy.

### 2. Create a table

Open **Table Editor → New table**. Name it `todos` and keep the default columns (`id`, `created_at`), then add a text column called `title`. Click **Create table**.

The table starts with **Row level security** switched on, which means *nobody* can read it through the API until you add a rule. That is the safe default.

### 3. Add a rule so people can read the table

Open **Policies**, click **New policy** on `todos`, choose the template **Anyone can read**, and create it.

### 4. Add a row

Back in **Table Editor**, click **Insert row** and enter a title such as `Buy milk`.

### 5. Read it from the outside

Replace the three values with the ones from your Project API card:

```bash
curl "http://localhost:3001/v1/projects/PROJECT_ID/rest/v1/todos?select=*" \
  -H "apikey: ANON_KEY"
```

You should see:

```json
[{"id":"3f1c2a9e-7b4d-4e2a-9c61-5d8e0b7a1f23","created_at":"...","title":"Buy milk"}]
```

You just used your own backend. To *write* data you add more policies, for example "signed-in users can insert". The **Policies** page has templates, and the **API Docs** page shows ready-made code for your own tables.

---

## Words you will see

| Term | Meaning |
|---|---|
| **Project** | One backend: its own database area, users, files and keys. You can have many. |
| **Anon key** | A public key your app ships with. It lets visitors who are not signed in act as "anonymous". Safe to put in a website **only if RLS is on**. |
| **Service key** | A secret key that skips all the rules. Use it on your own server only, **never in a website or app**. |
| **Access token** | Proof that a user signed in. Your app sends it so the rules know *who* is asking. |
| **RLS / policy** | Row level security. A policy is a rule like "a user can only read rows where `owner = their id`". |
| **Bucket** | A folder-like container for uploaded files. Public buckets can be read by anyone; private ones need permission. |
| **Realtime** | Live updates pushed to your app over a WebSocket. Turn it on per table. |
| **Schema** | A named area inside a Postgres database. Each project gets its own. |
| **JWT** | The signed token format used for sign-in. |

---

## Run it for development

Use this if you want to change the code.

**You need:** Node.js 20+, [pnpm](https://pnpm.io/) 10, and PostgreSQL 14+ with a user that has the `CREATEROLE` permission (the `postgres` superuser works).

```bash
pnpm install
cp .env.example .env     # set DATABASE_URL and JWT_SECRET
pnpm --filter @lightbase/core build
pnpm --filter @lightbase/api dev          # API on http://localhost:3001
pnpm --filter @lightbase/dashboard dev    # dashboard on http://localhost:3000
```

Run the last two commands in separate terminals. The API creates its own tables the first time it starts.

- **Files** are saved to `./data/storage` on your disk by default. To use AWS S3, Cloudflare R2, SeaweedFS or similar, set `STORAGE_DRIVER=s3` and the `STORAGE_*` variables.
- **Emails** are not sent unless you set `RESEND_API_KEY`. Without it, confirmation and password-recovery links are **printed in the API terminal**, which is handy while developing.

### One address for everything (optional)

The dashboard is built knowing the API's address (`API_PUBLIC_URL`). To serve both from one address, start the bundled nginx proxy:

```bash
docker compose --profile proxy up -d
```

It listens on port 8080. Build the dashboard with `API_PUBLIC_URL=http://<host>:8080`, and set `DASHBOARD_URL=http://<host>:8080` so the API accepts sign-ins from that address.

---

## Using it from your app (SDK)

```bash
npm install @lightbase/sdk
```

```ts
import { createClient } from '@lightbase/sdk'

// 1. Connect (use the values from your Project API card)
const lb = createClient('http://localhost:3001', ANON_KEY, { projectId: PROJECT_ID })

// 2. Sign users up and in
await lb.auth.signUp({ email, password })
await lb.auth.signInWithPassword({ email, password })

// 3. Read data: not-done to-dos, newest first, first 10
const { data, error } = await lb.from('todos')
  .select('id, title')
  .eq('done', false)
  .order('id', { ascending: false })
  .range(0, 9)

// 4. Write data
await lb.from('todos').insert({ title: 'Ship it' }).select().single()

// 5. Call a SQL function you wrote
await lb.rpc('add_numbers', { a: 1, b: 2 })

// 6. Upload a file
await lb.storage.from('avatars').upload('me.png', file, { upsert: true })

// 7. Listen for live changes
lb.channel('todos')
  .on('postgres_changes', { event: '*', table: 'todos' }, (payload) => console.log(payload))
  .subscribe()
```

The SDK's shape is close to `supabase-js`, so most examples you find for that will feel familiar.

---

## API reference

This section is for when you want to call the API directly, without the SDK. You can skip it at first.

**Base URL:** `http://<api>/v1/projects/<project_id>`

Every request needs an `apikey` header (or `?apikey=` in the URL): the anon key, the service key, or a custom key. Signed-in users also send `Authorization: Bearer <access_token>`.

### REST: `/rest/v1`

```
GET    /rest/v1/todos?select=id,title,owner:profiles(name)&done=eq.false&order=id.desc&limit=10
POST   /rest/v1/todos                     body: object or array    Prefer: return=representation
POST   /rest/v1/todos?on_conflict=id      Prefer: resolution=merge-duplicates   (upsert)
PATCH  /rest/v1/todos?id=eq.1
DELETE /rest/v1/todos?id=eq.1
POST   /rest/v1/rpc/my_function           body: named arguments
```

- **Filters:** `eq neq gt gte lt lte like ilike is in cs cd`, and `not.<op>` to negate. Combine with `or=(a.eq.1,b.gt.2)` and `and=(…)`.
- **Count:** send `Prefer: count=exact` and read the `Content-Range` header.
- **One row:** send `Accept: application/vnd.pgrst.object+json` to get a single object. You get a 406 error if the result is not exactly one row.

### Auth: `/auth`

| Endpoint | What it does |
|---|---|
| `POST /signup` | `{ email, password, data? }` creates a user |
| `POST /token?grant_type=password` | `{ email, password }` signs in |
| `POST /token?grant_type=refresh_token` | `{ refresh_token }` gets a new token (each refresh token works once; reusing one signs the session out) |
| `GET/PUT /user` | Read or update the current user |
| `POST /logout` | Body `{ "scope": "global" }` signs out everywhere |
| `POST /recover`, `POST /resend`, `POST /verify`, `GET /verify` | Email flows |
| `/admin/users` | List, create, update (ban, confirm) and delete users. Service key only |

### Storage: `/storage`

- **Buckets:** `GET|POST /buckets`, `PUT|DELETE /buckets/:id`, `POST /buckets/:id/empty`
- **Files:**
  - Upload: `POST|PUT /object/:bucket/<path>` (a multipart `file`, or a raw body; add `x-upsert: true` to overwrite)
  - Download: `GET /object/:bucket/<path>`
  - Delete: `DELETE /object/:bucket/<path>`
  - List: `POST /list/:bucket` with `{ prefix }`
  - Move: `POST /object/move`
- **Links:**
  - Temporary link: `POST /object/sign/:bucket/<path>` with `{ expiresIn }`
  - Public file: `GET /object/public/:bucket/<path>`
- **Who can do what:**
  - The service key can do anything.
  - Signed-in users can read every file, create new ones, and change or delete their own.
  - Anonymous visitors can read files in public buckets only.

### Realtime

Connect to `ws://<api>/realtime/v1/websocket?project_id=<id>&apikey=<key>[&token=<access_token>]`, then:

```jsonc
→ { "type": "subscribe", "id": "1", "table": "todos", "event": "*", "filter": "done=eq.false" }
← { "type": "change", "ids": ["1"], "payload": { "table": "todos", "type": "INSERT", "new_record": {…}, "old_record": null } }
```

Switch realtime on for a table in the dashboard (**Realtime**, or **Table Editor → Structure**). Updates respect your RLS rules, so a user only receives rows they are allowed to see.

---

## How projects are kept apart

You do not need this to use Lightbase, but it explains why it is safe to host many projects on one database.

Each project gets its own **schema**, `proj_<id>`, and four Postgres **roles**:

| Role | Used for |
|---|---|
| `proj_<id>_owner` | Owns the project's tables. Used by the SQL editor, table changes, the service key, and direct connections (its password is in **Settings**). |
| `proj_<id>_anon` | What requests with the anon key run as. |
| `proj_<id>_authenticated` | What requests from a signed-in user run as. |
| `proj_<id>_authenticator` | The login the API itself uses. For each request it switches to the anon or authenticated role. |

Every API request runs inside a database transaction, as the correct role, with the user's identity, the project's schema and a time limit set. Because Postgres itself enforces the rules, RLS policies behave exactly as they do in plain Postgres. A project's roles cannot see other projects or the platform's own tables.

---

## Security notes

- **Database passwords are encrypted at rest.** Each project's database password is stored encrypted (AES-256-GCM), using the key from `ENCRYPTION_KEY` (or `JWT_SECRET` if that is not set). Postgres only receives a hashed form, so the real password never shows up in database logs. **Set `ENCRYPTION_KEY` once and never change it**, or the stored passwords can no longer be read.
- **Dashboard sign-in uses a cookie.** Signing in sets an `HttpOnly` cookie called `lb_session`. Page scripts cannot read it, which protects against token theft. Changes made with the cookie must come from an address listed in `DASHBOARD_URL`, which protects against CSRF. Changing your password, or choosing **Sign out everywhere** in the account menu, signs out every other device.
- **Scripts can still use a Bearer token.** Send `Authorization: Bearer <token>` with the token from `/platform/auth/login`. The dashboard cookie is never accepted on the project API.
- **Keep the service key private.** It bypasses all row level security.
- **For a public server:** use HTTPS, set strong secrets, close sign-ups after you register, and do not expose database or storage ports to the internet.

---

## Settings

Everything is configured in `.env`. [`.env.example`](.env.example) lists every option with comments. The important ones:

| Setting | Default | What it does |
|---|---|---|
| `POSTGRES_PASSWORD` | none (**required** for Docker) | Password for the database server. |
| `S3_SECRET_KEY` | none (**required** for Docker) | Password for the bundled file storage. |
| `JWT_SECRET` | none (**required**) | Signs sign-in tokens. Use 32+ random characters in production. |
| `ENCRYPTION_KEY` | `JWT_SECRET` | Encrypts stored database passwords. Do not change after first start. |
| `DATABASE_URL` | none | Postgres connection (when running without Docker). Needs `CREATEROLE`. |
| `DASHBOARD_URL` | `http://localhost:3000` | Address(es) the dashboard is served from, separated by commas. |
| `API_PUBLIC_URL` | `http://localhost:3001` | The API's public address. Used in links and baked into the dashboard. |
| `SESSION_COOKIE_SAMESITE` | `lax` | `lax`, `strict` or `none`. Use `none` only if the dashboard and API are on different sites (needs HTTPS). |
| `SESSION_COOKIE_SECURE` | on for `https` | Marks the cookie HTTPS-only. |
| `STORAGE_DRIVER` | `local` | `local` for disk, `s3` for S3-compatible storage. |
| `PLATFORM_ALLOW_SIGNUP` | `true` | Whether new people can register on the dashboard. |
| `LOG_RETENTION_DAYS` | `7` | How long request logs are kept. |

---

## Troubleshooting

**`docker compose up` complains about a missing variable.**
`POSTGRES_PASSWORD`, `S3_SECRET_KEY` and `JWT_SECRET` must be set in `.env`.

**"port is already allocated" (often 5432).**
Another Postgres is already running. Set a different `POSTGRES_PORT` in `.env`, for example `5433`, and start again.

**I can open the dashboard but cannot sign in, or it says the request is forbidden.**
The address in your browser must be listed in `DASHBOARD_URL`. If you use the nginx proxy on port 8080, set `DASHBOARD_URL=http://localhost:3000,http://localhost:8080`.

**The dashboard shows errors or cannot reach the API.**
The API address is baked into the dashboard when it is built. If you change `API_PUBLIC_URL`, rebuild: `docker compose up -d --build`.

**My table returns an empty list `[]` from the API.**
That is usually row level security doing its job. Add a policy on the **Policies** page, or check that you are using the right key.

**I changed `ENCRYPTION_KEY` and now project passwords fail.**
Stored passwords were encrypted with the old key. Put the old key back.

**Where are the logs?**
`docker compose logs -f api` shows the API. In development, they print in the terminal where you ran it.

---

## Testing

```bash
# API unit and integration tests (need a Postgres; default is postgres:postgres@127.0.0.1:5432/lightbase_test)
createdb lightbase_test
pnpm --filter @lightbase/api test

# SDK end-to-end tests against a running API
LB_API_URL=http://localhost:3001 pnpm --filter @lightbase/sdk test

# Type checks for every package
pnpm typecheck
```

---

## Project layout

```
apps/
  api/          The backend: platform API, REST, auth, storage, realtime (Express + TypeScript)
  dashboard/    The web dashboard (Next.js 14)
  sdk/          The client library your app installs
packages/
  core/         Types and errors shared by the packages above
infrastructure/
  nginx/        Optional reverse-proxy config
docs/
  ARCHITECTURE-CHEATSHEET.md   A short technical overview of how it all works
```

New to the code? Start with [`docs/ARCHITECTURE-CHEATSHEET.md`](docs/ARCHITECTURE-CHEATSHEET.md).

## License

MIT
