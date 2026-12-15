-- ════════════════════════════════════════════════════════════════════════════
-- 003 — Revocable dashboard sessions
-- ════════════════════════════════════════════════════════════════════════════
-- Platform tokens carry the user's session_version. Bumping it (sign out
-- everywhere, password change) invalidates every token issued before.
ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;
