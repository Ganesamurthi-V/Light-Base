# Supabase Lite

An open-source, self-hosted Backend-as-a-Service built on PostgreSQL.
Gives you a database, auth, file storage, realtime, and auto-CRUD REST API — all in one deployable stack.

## Architecture

```
Dashboard (Next.js :3000)
        │
        ▼
   Nginx (:80)
        │
   ┌────┴────┐
   ▼         ▼
API (NestJS  Dashboard
  :3001)
   │
   ├── /platform/auth       ← Dashboard login
   ├── /platform/projects   ← Project management
   ├── /v1/projects/:id/auth     ← Per-project auth
   ├── /v1/projects/:id/rest/v1  ← Auto-CRUD API
   ├── /v1/projects/:id/storage  ← File storage
   └── /realtime/v1/websocket   ← Live changes
        │
   ┌────┴──────────┐
   ▼               ▼
PostgreSQL        MinIO
(port 5432)     (port 9000)
        │
      Redis
    (port 6379)
```

## Quick Start

### 1. Clone and configure

```bash
git clone https://github.com/yourusername/supabase-lite.git
cd supabase-lite
cp .env.example .env
```

Edit `.env` — the only required change is a strong `JWT_SECRET`:

```bash
# Generate a secure secret:
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

### 2. Start everything

```bash
docker compose up -d
```

This starts: PostgreSQL, Redis, MinIO, the API, and the Dashboard.

### 3. Open the dashboard

Navigate to **http://localhost:3000** and register your first account.
The first registered user automatically becomes admin.

### 4. Create a project

Click **New project**, give it a name, and you'll get:
- A database schema
- An anon key and service role key
- Auth, storage, realtime, and a REST API — all ready to use

## SDK Usage

```bash
npm install @supabase-lite/sdk
```

```typescript
import { createClient } from '@supabase-lite/sdk'

const sl = createClient(
  'http://localhost:3001',
  'your-anon-key',
  { projectId: 'your-project-id' }
)

// ── Auth ──────────────────────────────────────────────────
await sl.auth.signUp('user@example.com', 'password123')
await sl.auth.signInWithPassword('user@example.com', 'password123')
const { data: { user } } = await sl.auth.getUser()

// ── Database (auto-CRUD) ──────────────────────────────────
// SELECT
const { data, error } = await sl.from('todos')
  .select('*')
  .eq('done', false)
  .order('created_at', { ascending: false })
  .limit(20)

// INSERT
const { data: todo } = await sl.from('todos')
  .insert({ title: 'Buy milk', done: false })

// UPDATE
await sl.from('todos').update({ done: true }).eq('id', '123')

// DELETE
await sl.from('todos').delete().eq('id', '123')

// ── Realtime ──────────────────────────────────────────────
sl.realtime
  .channel('public', 'todos')
  .on('*', (payload) => console.log('Change:', payload))
  .subscribe()
```

## API Reference

All project-scoped endpoints are under `/v1/projects/:projectId/`.

### Auth

| Method | Path | Description |
|--------|------|-------------|
| POST | `.../auth/signup` | Register a new user |
| POST | `.../auth/token` | Sign in (password or refresh_token grant) |
| POST | `.../auth/logout` | Sign out |
| GET  | `.../auth/user` | Get current user |
| PUT  | `.../auth/user` | Update current user |

### Database (Auto-CRUD)

| Method | Path | Description |
|--------|------|-------------|
| GET    | `.../rest/v1/:table` | Select rows |
| POST   | `.../rest/v1/:table` | Insert row(s) |
| PATCH  | `.../rest/v1/:table` | Update rows |
| DELETE | `.../rest/v1/:table` | Delete rows |

**Query string filters** (PostgREST-compatible):

```
GET /rest/v1/todos?done=eq.false&created_at=gte.2024-01-01&limit=10&order=created_at.desc
```

Operators: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`, `ilike`, `in`, `is`

### Storage

| Method | Path | Description |
|--------|------|-------------|
| GET    | `.../storage/buckets` | List buckets |
| POST   | `.../storage/buckets` | Create bucket |
| DELETE | `.../storage/buckets/:id` | Delete bucket |
| GET    | `.../storage/object/:bucket/*` | Download file |
| POST   | `.../storage/object/:bucket/*` | Upload file |
| DELETE | `.../storage/object/:bucket/*` | Delete file |
| GET    | `.../storage/list/:bucket` | List objects |

## Development

### Prerequisites

- Node.js 20+
- pnpm (`npm install -g pnpm`)
- Docker & Docker Compose

### Local dev (with hot reload)

```bash
# Start backing services only
docker compose up postgres redis minio minio-setup -d

# Install dependencies
pnpm install

# Copy and edit env
cp .env.example .env

# Run everything in dev mode
pnpm dev
```

API runs on `:3001`, dashboard on `:3000`.

### Project structure

```
supabase-lite/
├── apps/
│   ├── api/                  # Express + TypeScript backend
│   │   └── src/
│   │       ├── auth/         # JWT auth service
│   │       ├── database/     # Query engine, migrations, SQL editor
│   │       ├── storage/      # MinIO/S3 storage
│   │       ├── realtime/     # WebSocket + pg NOTIFY
│   │       ├── projects/     # Project management
│   │       ├── platform/     # Dashboard auth
│   │       └── middleware/   # Auth, error handling
│   ├── dashboard/            # Next.js 14 app
│   │   └── src/app/
│   │       ├── login/        # Login / register
│   │       ├── projects/     # Project list
│   │       └── projects/[projectId]/
│   │           ├── editor/   # SQL editor (Monaco)
│   │           ├── auth/     # User management
│   │           ├── storage/  # File browser
│   │           ├── api-keys/ # Keys & SDK snippet
│   │           └── settings/ # Project settings
│   └── sdk/                  # TypeScript client SDK
│       └── src/index.ts      # createClient, from(), auth, realtime
├── packages/
│   └── core/                 # Shared types & errors
├── infrastructure/
│   └── nginx/nginx.conf      # Reverse proxy config
├── docker-compose.yml
├── .env.example
└── turbo.json
```

## Roadmap

| Version | Features |
|---------|----------|
| **v1** ✅ | PostgreSQL · NestJS API · JWT Auth · Auto-CRUD · SQL Editor · Dashboard |
| **v2** | MinIO storage · Realtime WebSockets · Row Level Security UI |
| **v3** | API key management · Logs viewer · Dashboard improvements |
| **v4** | Serverless functions · Multi-tenancy schemas · Monitoring (Prometheus/Grafana) |

## Contributing

PRs welcome. For major changes, open an issue first.

## License

MIT
