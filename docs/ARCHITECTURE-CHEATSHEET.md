# Lightbase — architecture cheat sheet

## 30-second pitch

Lightbase is a self-hosted Backend-as-a-Service. You create a *project* in the dashboard and get a Postgres-backed REST API, auth, file storage, realtime, an SDK and a dashboard. Many projects share one Postgres, kept apart by schemas and roles. It is a learning-scale project with a Supabase-like concept, not a replacement.

## Stack

| Part | Tech | Path |
|---|---|---|
| API | Node 22, Express, TypeScript (ESM), `pg`, `ws` | `apps/api` |
| Dashboard | Next.js 14 (app router), Tailwind | `apps/dashboard` |
| SDK | TypeScript client | `apps/sdk` |
| Shared types and errors | | `packages/core` |
| Infra | Docker Compose: Postgres 16, SeaweedFS (S3), API, dashboard, optional nginx | `docker-compose.yml` |

Monorepo with pnpm and turbo.

## Diagram

```
Browser (dashboard) ──cookie──▶ /platform/*   projects, SQL editor, keys, settings
App / SDK ──apikey (+ user JWT)──▶ /v1/projects/:id/rest | auth | storage
                                   │
                          resolveProject → resolveRequestContext (who is calling?)
                                   │
                    BEGIN; SET LOCAL ROLE proj_<id>_<role>;
                           set_config(jwt claims, search_path, timeout)
                                   │
                         Postgres RLS decides what rows are visible
```

## Two planes

1. **Platform plane (`/platform`)** is the dashboard's own API. It covers accounts, projects and admin tools (SQL editor, table DDL, API keys). It authenticates with a cookie.
2. **Project plane (`/v1/projects/:id`)** is what an app built on Lightbase calls. It authenticates with API keys and user JWTs.

## Multi-tenancy (the key idea)

Each project gets a schema `proj_<hex>` and four roles:

| Role | Used for |
|---|---|
| `_owner` | Owns the schema. SQL editor, DDL, direct connections |
| `_anon` | Requests with the anon key |
| `_authenticated` | Requests with a signed-in user's token |
| `_authenticator` | Login role for the API pool; it switches to anon or authenticated per request |

Per request, in one transaction:
`SET LOCAL ROLE <role>` plus `set_config` for `request.jwt.claims`, `search_path` and `statement_timeout`.
Because Postgres itself enforces access, RLS policies, grants and `auth.uid()` work as in plain Postgres. See `apps/api/src/database/projectDb.ts`.

Isolation holds because each project's roles have no rights on other projects' schemas or the platform tables, and `public` is locked down.

## Credentials

- **anon key**: public, runs as `_anon`.
- **service key**: bypasses RLS, server-side only.
- **custom keys** (`lb_pk_` / `lb_sk_`): stored as SHA-256 hashes.
- **user JWT**: a project user's session. Refresh tokens rotate, and reusing one revokes the whole family.
- **platform JWT**: the project owner's dashboard token. It maps to service_role on `/v1`.
- Resolution order is in `middleware/apiContext.ts`. Keys are compared with a timing-safe compare.

## Security work (good interview material)

- **Encrypted DB passwords.** The owner role's password is stored AES-256-GCM encrypted (`lib/secrets.ts`, key from HKDF of `ENCRYPTION_KEY`, falling back to `JWT_SECRET`). Postgres gets only a SCRAM-SHA-256 verifier. Old plaintext values are encrypted at startup.
- **Cookie sessions.** `lb_session` is HttpOnly and scoped to `/platform`, with a configurable SameSite and a Secure flag for https. The token never reaches page JavaScript.
- **CSRF.** For cookie-authenticated writes, `Origin` must be in `DASHBOARD_URL` and a missing Origin is rejected. Bearer requests skip this, since they aren't ambient credentials.
- **CORS.** Credentials are allowed only for dashboard origins.
- **Revocation.** `platform_users.session_version` goes into the token as `sv`. A password change or "sign out everywhere" bumps it, and every older token fails.
- The cookie is never accepted on `/v1`, so a stolen browser session can't call project data APIs by itself.

## Feature map

| Feature | Where |
|---|---|
| REST with filters, `select`, ordering, upserts | `database/queryEngine.ts`, `dataRoutes.ts` |
| Auth (signup, password, refresh, recovery, bans) | `auth/` |
| Storage (local or S3 driver, signed URLs, buckets) | `storage/` |
| Realtime (WebSocket on table changes) | `realtime/realtimeServer.ts` |
| Provisioning (schema, roles, grants) | `projects/provisioning.ts`, `roles.ts` |
| DDL (create or alter tables and columns) | `projects/ddl.ts` |
| Migrations for platform tables | `database/migrations/files/*.sql` |
| Request logs and retention job | `middleware/requestLogger.ts`, `jobs/` |

## Testing

- 43 API tests (vitest): 17 unit and 26 integration against real Postgres, covering RLS isolation, encryption, cookie flags, CSRF and revocation.
- SDK end-to-end tests: 4.
- A browser test with Playwright (20 checks): login, table editor, storage, sign-out everywhere.
- Docker Compose upgrade test: old build → new build on the same volumes, with data preserved.

## Honest limitations

- Single server. No clustering, read replicas or point-in-time recovery.
- No connection pooler like PgBouncer. Many active projects means many pools.
- No edge functions. Realtime is simple.
- Not load-tested, and not run on a public server with HTTPS.
- Rate limiting is basic.

## Likely questions, short answers

**Why one Postgres with schemas instead of a database per project?** It is cheaper and simpler to run, and role-based isolation is strong enough for this scale. A database per project would isolate more but costs more and is harder to manage.

**How does RLS work through an API?** Each request runs in a transaction that switches to a low-privilege role and exposes the JWT claims as settings. Policies read them with `auth.uid()`.

**Why cookies over localStorage?** HttpOnly cookies can't be read by scripts, so an XSS bug can't steal the session. The trade-off is CSRF, handled with the Origin check and SameSite.

**Why encrypt rather than hash DB passwords?** The dashboard has to show the password again and the API needs it to connect, so it must be reversible. Hashing wouldn't work, and encryption protects database dumps and backups.

**What would you do next?** Backups and PITR, PgBouncer, stronger rate limiting, CI, HTTPS in the stack, and metrics.
