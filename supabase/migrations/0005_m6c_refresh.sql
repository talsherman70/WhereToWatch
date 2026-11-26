-- Migration 0005: M6-C automatic availability refresh
--
-- Changes:
--   1. Add requests_used column to ingestion_jobs
--   2. Create api_request_log table (crash-safe pre-request budget tracking)
--   3. Create api_budget_counters table (MVCC-safe atomic monthly budget counters)
--   4. Add explicit_expiry column to availability_observations
--   5. Create refresh_watermarks table (per-provider change-feed checkpoints)
--   6. Data migration: identify genuine MOTN expiration dates vs synthetic TTL
--   7. Enable RLS on server-only tables (api_budget_counters, api_request_log, refresh_watermarks)
--
-- Impact on existing production records (availability_observations):
--
--   VERIFIED, valid_until IS NULL:
--     runStalenessSweep(): "valid_until < now()" is NULL in SQL → NOT swept.
--     explicit_expiry remains FALSE → computeConfidence() receives null validUntil.
--     Confidence at query time:
--       - checked_at within 14 days → 'verified'
--       - checked_at older than 14 days + first cron has not yet run (no watermark):
--         → 'stale' (transient: becomes 'monitored' after first successful cron run)
--
--   VERIFIED, valid_until IS NOT NULL, genuine MOTN date (explicit_expiry set to TRUE by step 6):
--     runStalenessSweep(): transitions to STALE if valid_until < now().
--     computeConfidence() uses valid_until; returns 'stale' if expired.
--
--   VERIFIED, valid_until IS NOT NULL, synthetic TTL (explicit_expiry remains FALSE):
--     runStalenessSweep(): WHERE explicit_expiry = TRUE → NOT swept (safe).
--     computeConfidence() receives null validUntil (synthetic dates suppressed).
--     Confidence governed by checked_at TTL + watermark only.
--
--   STALE / UNAVAILABLE / UNVERIFIED:
--     Not affected. computeConfidence() always returns 'stale' for these statuses.
--
-- After the first successful cron run (run-refresh.ts with RUN_TYPE=auto):
--   - refresh_watermarks is populated with processedThrough timestamps.
--   - All VERIFIED records with checked_at > 14 days ago and valid_until IS NULL
--     (or synthetic valid_until, explicit_expiry=FALSE) transition from 'stale' to
--     'monitored' automatically at query time.
--   - No additional DB backfill required; confidence is computed at read time.

-- 1. Track per-job API request consumption
ALTER TABLE ingestion_jobs
  ADD COLUMN IF NOT EXISTS requests_used integer NOT NULL DEFAULT 0;

-- 2. API request log
-- Each row represents one pre-consumed MOTN API request.
-- Inserted BEFORE the HTTP call so a crash cannot cause under-counting.
-- billing_month is YYYY-MM (UTC calendar month) derived at insert time.
CREATE TABLE IF NOT EXISTS api_request_log (
  id            bigserial    PRIMARY KEY,
  source        text         NOT NULL,
  run_type      varchar(8)   NOT NULL DEFAULT 'auto',  -- 'auto' | 'manual'
  billing_month varchar(7)   NOT NULL,                 -- YYYY-MM UTC
  job_id        uuid         REFERENCES ingestion_jobs(id) ON DELETE SET NULL,
  created_at    timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_api_request_log_budget
  ON api_request_log (source, run_type, billing_month);

CREATE INDEX IF NOT EXISTS idx_api_request_log_total
  ON api_request_log (source, billing_month);

-- 3. MVCC-safe budget counters
-- Atomic conditional UPDATE avoids READ COMMITTED MVCC races that could allow
-- two concurrent processes to both see count < limit and both insert, causing
-- over-counting. The UPDATE is atomic: count + 1 WHERE count < limit.
-- api_request_log is retained for audit history; budget decisions use this table.
-- Existing records: none (new table). First reserveRequest() call inserts the row.
CREATE TABLE IF NOT EXISTS api_budget_counters (
  source        text        NOT NULL,
  run_type      varchar(8)  NOT NULL DEFAULT 'auto',
  billing_month varchar(7)  NOT NULL,
  count         integer     NOT NULL DEFAULT 0,
  PRIMARY KEY (source, run_type, billing_month)
);

-- 4. explicit_expiry column for availability_observations
-- Marks whether valid_until was set from an authoritative MOTN expiresOn date
-- (true) or is a synthetic checkedAt+90d TTL fallback (false).
--
-- Migration safety:
--   All existing records get explicit_expiry = false (the safe default).
--   The staleness sweep (runStalenessSweep) now filters: WHERE explicit_expiry = TRUE
--   AND valid_until < now(). Records with synthetic TTL fallbacks remain VERIFIED
--   until a REMOVED event is received — they are not swept by the TTL.
--   computeConfidence() callers pass null for validUntil when explicit_expiry = false,
--   so synthetic expiry dates cannot trigger the 'stale' confidence path.
ALTER TABLE availability_observations
  ADD COLUMN IF NOT EXISTS explicit_expiry boolean NOT NULL DEFAULT false;

-- 5. Per-provider refresh watermarks
--
-- processed_through: the run_start_time of the last FULLY completed refresh for
-- this (source, provider_slug) pair. Advanced only after all change types
-- complete successfully. Used as the base for the next run's `since` parameter.
--
-- coverage_since: the EARLIEST `since` timestamp ever used in a completed refresh
-- for this (source, provider_slug) pair. Advanced only backward (LEAST of existing
-- and new). NULL until the first completed cron run writes it.
--
-- Why coverage_since matters (see computeConfidence in freshness.ts):
--   'monitored' confidence requires that the change-feed has covered the period
--   from at least `checkedAt + directTtlDays` to now — i.e., coverage started
--   before the initial observation's direct-TTL verification expired.
--   Without this check, a fresh watermark from a cron that only looked back 14 days
--   would incorrectly grant 'monitored' to 60-day-old observations.
CREATE TABLE IF NOT EXISTS refresh_watermarks (
  source             text         NOT NULL,
  provider_slug      varchar(32)  NOT NULL,
  processed_through  timestamptz  NOT NULL,
  coverage_since     timestamptz,            -- NULL until first completed cron run
  updated_at         timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (source, provider_slug)
);

-- 6. Data migration: identify genuine MOTN expiration dates in existing records
--
-- Background: before M6-C, computeValidUntil() set valid_until = checked_at + 90 days
-- whenever MOTN provided no expiresOn value. All pre-M6-C records were added with
-- explicit_expiry = false (the column default).
--
-- Heuristic: if valid_until IS NOT NULL AND differs from checked_at + 90 days by more
-- than 1 hour, the value originated from an authoritative MOTN expiresOn timestamp.
-- Set explicit_expiry = TRUE for these records so the staleness sweep and
-- computeConfidence() treat them correctly.
--
-- Conservative default: records within ±1 hour of the synthetic TTL (ambiguous) or
-- with valid_until IS NULL (no expiry set) remain explicit_expiry = FALSE. A false
-- negative (genuine date kept as synthetic) is safer than a false positive (synthetic
-- TTL triggers an incorrect staleness sweep).
--
-- 7776000 = 90 × 86400 seconds (the synthetic TTL used by computeValidUntil pre-M6-C)
-- 3600    = 1 hour tolerance (accommodates sub-second timestamp rounding)
UPDATE availability_observations
SET explicit_expiry = TRUE
WHERE valid_until IS NOT NULL
  AND ABS(EXTRACT(EPOCH FROM (valid_until - checked_at)) - 7776000) > 3600;

-- 6b. Backfill coverage_since for any existing refresh_watermarks rows.
-- Use the earliest completed incremental_refresh job as an approximation for
-- when change-feed coverage began. NULL if no such job exists (conservative:
-- the first post-migration cron run will set coverage_since properly).
UPDATE refresh_watermarks rw
SET coverage_since = (
  SELECT MIN(j.completed_at)
  FROM   ingestion_jobs j
  WHERE  j.source::text = rw.source
    AND  j.status        = 'COMPLETED'
    AND  j.job_type      = 'incremental_refresh'
);
-- If no incremental_refresh job exists for a provider, coverage_since stays NULL.
-- The next successful cron run will populate it via advanceWatermark().

-- 7. Row Level Security for server-only M6-C tables
--
-- These tables are accessed exclusively via the service-role connection, which
-- bypasses RLS. Enabling RLS with no permissive policies denies all access to
-- the authenticated and anon roles, preventing accidental client-side access.
--
-- The service role used by Next.js API routes bypasses RLS unconditionally,
-- so no policies need to be granted to it.
ALTER TABLE api_budget_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_request_log     ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_watermarks  ENABLE ROW LEVEL SECURITY;
