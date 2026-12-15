-- ════════════════════════════════════════════════════════════════════════════
-- 002 — Per-project isolation, RLS helpers, realtime, logs, auth extensions
-- ════════════════════════════════════════════════════════════════════════════

-- ─── Lock down the platform schema ───────────────────────────────────────────
-- Project roles must never see platform tables (platform_users, auth_users…).
DO $$
BEGIN
  REVOKE ALL ON SCHEMA public FROM PUBLIC;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Could not revoke PUBLIC access on schema public (not owner) — skipping';
END $$;

-- ─── auth helper functions (usable inside RLS policies) ──────────────────────
CREATE SCHEMA IF NOT EXISTS auth;

CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION auth.role() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.role', true), '')
$$;

CREATE OR REPLACE FUNCTION auth.email() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT auth.jwt() ->> 'email'
$$;

GRANT USAGE ON SCHEMA auth TO PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO PUBLIC;

-- ─── realtime: generic change-notification trigger ───────────────────────────
CREATE SCHEMA IF NOT EXISTS realtime;

CREATE OR REPLACE FUNCTION realtime.notify_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  payload jsonb;
  body    text;
BEGIN
  payload := jsonb_build_object(
    'schema', TG_TABLE_SCHEMA,
    'table', TG_TABLE_NAME,
    'type', TG_OP,
    'commit_timestamp', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'old_record', CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    'new_record', CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END
  );
  body := payload::text;

  -- pg_notify payloads are limited to 8000 bytes
  IF octet_length(body) > 7900 THEN
    payload := jsonb_build_object(
      'schema', TG_TABLE_SCHEMA,
      'table', TG_TABLE_NAME,
      'type', TG_OP,
      'commit_timestamp', payload->>'commit_timestamp',
      'old_record', NULL,
      'new_record', NULL,
      'truncated', true
    );
    body := payload::text;
  END IF;

  PERFORM pg_notify('supabase_lite_changes', body);
  RETURN NULL;
END;
$$;

GRANT USAGE ON SCHEMA realtime TO PUBLIC;
GRANT EXECUTE ON FUNCTION realtime.notify_changes() TO PUBLIC;

-- ─── Projects ────────────────────────────────────────────────────────────────
ALTER TABLE projects ADD COLUMN IF NOT EXISTS db_password TEXT NOT NULL DEFAULT encode(gen_random_bytes(24), 'hex');
ALTER TABLE projects ADD COLUMN IF NOT EXISTS auth_settings JSONB NOT NULL DEFAULT '{}';

-- ─── Auth users ──────────────────────────────────────────────────────────────
ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;
ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ;
ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS raw_app_meta_data JSONB NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS auth_users_confirm_token_idx ON auth_users(email_confirm_token) WHERE email_confirm_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS auth_users_recovery_token_idx ON auth_users(recovery_token) WHERE recovery_token IS NOT NULL;
DROP INDEX IF EXISTS auth_users_email_idx; -- duplicate of the UNIQUE(project_id, email) index

-- ─── Storage ─────────────────────────────────────────────────────────────────
ALTER TABLE storage_buckets ADD COLUMN IF NOT EXISTS file_size_limit BIGINT;
ALTER TABLE storage_buckets ADD COLUMN IF NOT EXISTS allowed_mime_types TEXT[];
ALTER TABLE storage_objects ADD COLUMN IF NOT EXISTS owner_id UUID;
ALTER TABLE storage_objects ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS storage_objects_project_idx ON storage_objects(project_id);

-- ─── Request logs ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS request_logs (
  id          BIGSERIAL PRIMARY KEY,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  method      TEXT NOT NULL,
  path        TEXT NOT NULL,
  status      INT  NOT NULL,
  duration_ms INT  NOT NULL,
  role        TEXT,
  ip          TEXT,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS request_logs_project_time_idx ON request_logs(project_id, created_at DESC);

-- ─── RLS now uses real Postgres policies (pg_policies is the source of truth)
DROP TABLE IF EXISTS rls_policies;

-- ─── Misc triggers ───────────────────────────────────────────────────────────
CREATE OR REPLACE TRIGGER platform_users_updated_at
  BEFORE UPDATE ON platform_users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE OR REPLACE TRIGGER storage_buckets_updated_at
  BEFORE UPDATE ON storage_buckets
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE OR REPLACE TRIGGER storage_objects_updated_at
  BEFORE UPDATE ON storage_objects
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
