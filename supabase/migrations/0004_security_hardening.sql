-- Migration 0004: Security hardening
-- Adds account deletion tombstone and DB-backed event rate limiting.
--
-- Apply via: paste into Supabase SQL Editor → Run (use DATABASE_URL_UNPOOLED / direct connection)
--
-- Safety notes:
--   • All statements use IF NOT EXISTS or ADD COLUMN IF NOT EXISTS — safe to re-run.
--   • deleted_at is nullable; existing profiles are unaffected (NULL = active).

-- ── 1. Account deletion tombstone on profiles ─────────────────────────────
-- deleted_at: set by DELETE /api/me when a user requests account deletion.
-- NULL = active account. Non-null = deletion in progress or pending Auth cleanup.
-- After successful Supabase Auth user deletion the row is removed entirely.
-- A partial index enables efficient lookup for the cleanup job (CP4).

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_profiles_deleted_at
  ON profiles (deleted_at)
  WHERE deleted_at IS NOT NULL;

-- ── 2. DB-backed event rate limits ────────────────────────────────────────
-- Replaces the in-process Map in event-rate-limiter.ts with a shared DB table
-- so the per-user limit holds across all Vercel serverless instances.
--
-- user_id: internal UUID stored directly (not PII — not user-visible like email/IP).
-- window_minute: floor(unix_epoch_seconds / 60), matches search_rate_limits pattern.
-- Rows older than 2 hours are cleaned up by the application on each request.

CREATE TABLE IF NOT EXISTS event_rate_limits (
  user_id       text    NOT NULL,
  window_minute bigint  NOT NULL,
  count         integer NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, window_minute)
);

CREATE INDEX IF NOT EXISTS idx_event_rate_limits_window
  ON event_rate_limits (window_minute);
