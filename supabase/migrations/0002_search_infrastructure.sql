-- Migration 0002: Search infrastructure (pgvector, intent cache, rate limits)
-- Apply via: paste into Supabase SQL Editor → Run
--
-- Safety notes:
--   • All statements use IF EXISTS / IF NOT EXISTS — safe to re-run.
--   • title_embeddings table is empty at this point (embeddings not yet generated).
--   • The title_embeddings PK conversion drops the surrogate `id` column and
--     installs a composite PK on (title_id, model_id), matching the Drizzle schema.
--   • No existing data is affected by any DROP COLUMN.

-- ── 1. Enable pgvector ───────────────────────────────────────────────────────
-- Supabase projects have pgvector pre-installed (v0.7+ on recent projects).
CREATE EXTENSION IF NOT EXISTS vector;

-- ── 2. Convert title_embeddings to composite primary key ────────────────────
-- The initial migration (0000) created this table with a surrogate `id` UUID PK.
-- We drop `id` and promote (title_id, model_id) to the primary key so the Drizzle
-- schema and actual DB structure agree. The table is empty at this point.
ALTER TABLE title_embeddings DROP CONSTRAINT IF EXISTS title_embeddings_pkey;
ALTER TABLE title_embeddings DROP COLUMN IF EXISTS id;

-- The old unique index on (title_id, model_id) is now replaced by the PK.
DROP INDEX IF EXISTS uq_title_embeddings;
ALTER TABLE title_embeddings ADD PRIMARY KEY (title_id, model_id);

-- ── 3. Add vector(512) column ────────────────────────────────────────────────
-- Drop the jsonb placeholder added in migration 0000.
ALTER TABLE title_embeddings DROP COLUMN IF EXISTS embedding_json;
-- Add the real pgvector column. NULL until scripts/generate-embeddings.ts runs.
ALTER TABLE title_embeddings ADD COLUMN IF NOT EXISTS embedding vector(512);

-- ── 4. HNSW index for approximate nearest-neighbour search ──────────────────
-- m=16, ef_construction=64 are recommended starting values for ~8K vectors.
-- Tune after benchmarking (higher m/ef improves recall at cost of build time).
-- ESTIMATE: build time <5s on empty table; rebuild after bulk insert if needed.
CREATE INDEX IF NOT EXISTS idx_title_embeddings_hnsw
  ON title_embeddings
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- Partial index to skip titles with no embedding during searches.
CREATE INDEX IF NOT EXISTS idx_title_embeddings_model
  ON title_embeddings (model_id)
  WHERE embedding IS NOT NULL;

-- ── 5. LLM intent cache ──────────────────────────────────────────────────────
-- Stores gpt-4o-mini responses keyed by SHA-256(normalized_query). TTL 7 days.
CREATE TABLE IF NOT EXISTS search_intent_cache (
  query_hash   text PRIMARY KEY,
  intent_json  jsonb NOT NULL,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_intent_cache_expires
  ON search_intent_cache (expires_at);

-- ── 6. Rate limit tracking ───────────────────────────────────────────────────
-- ip_hash: SHA-256(ip_address) — raw IPs are never stored.
-- window_minute: floor(unix_epoch_seconds / 60).
-- Rows older than 2 hours are cleaned up by the application on each request.
CREATE TABLE IF NOT EXISTS search_rate_limits (
  ip_hash       text NOT NULL,
  window_minute bigint NOT NULL,
  count         integer NOT NULL DEFAULT 1,
  PRIMARY KEY (ip_hash, window_minute)
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window
  ON search_rate_limits (window_minute);
