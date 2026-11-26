/**
 * Per-provider change-feed watermarks.
 *
 * processed_through records the run_start_time of the last FULLY completed
 * incremental refresh for a (source, provider_slug) pair. It is advanced only
 * after ALL change types (new/removed/expiring) for the provider complete
 * without budget exhaustion or error.
 *
 * Usage in refresh.ts:
 *   const sinceDate = await getSince(db, source, slug);   // watermark - overlap
 *   const runStart  = new Date();                          // record now
 *   // ... process all change types ...
 *   if (allSucceeded) await advanceWatermark(db, source, slug, runStart);
 *
 * MOTN /changes has a 31-day lookback window. If a provider's watermark is
 * older than MAX_LOOKBACK_DAYS, a full re-ingest is required (the change feed
 * cannot reliably reconstruct the missing history).
 */

import { sql } from "drizzle-orm";
import type { Db } from "../../lib/db";

// ── Constants ────────────────────────────────────────────────────────────────

/** Seconds subtracted from processed_through when computing `since` for the
 *  next run. Absorbs clock drift between MOTN servers and our cron host. */
export const WATERMARK_OVERLAP_SECONDS = 600; // 10 minutes

/** MOTN /changes maximum historical lookback (documented as 31 days).
 *  If the last successful refresh is older than this, the change feed cannot
 *  reconstruct the gap; a full re-ingest is required. */
export const MAX_LOOKBACK_DAYS = 31;

/** Used as the initial since value when no watermark exists and no prior
 *  ingest can be found. 30 days covers the MOTN window minus 1-day buffer. */
export const DEFAULT_INITIAL_LOOKBACK_DAYS = 30;

// ── Watermark operations ─────────────────────────────────────────────────────

/**
 * Returns the current watermark (processed_through) for a provider, or null
 * if no watermark exists yet.
 */
export async function getWatermark(
  db: Db,
  source: string,
  providerSlug: string,
): Promise<Date | null> {
  const result = await db.execute<{ processed_through: Date | string }>(sql`
    SELECT processed_through
    FROM   refresh_watermarks
    WHERE  source        = ${source}
      AND  provider_slug = ${providerSlug}
    LIMIT 1
  `);
  const row = result[0];
  if (!row) return null;
  return row.processed_through instanceof Date
    ? row.processed_through
    : new Date(row.processed_through);
}

/**
 * Persist the watermark for a provider. Uses INSERT ... ON CONFLICT ... UPDATE
 * so it is safe to call multiple times.
 *
 * @param processedThrough The run_start_time of the successfully completed run.
 *   Must be recorded at the BEGINNING of the run (before any API calls), not at
 *   the end, so we do not claim to have processed events that occurred while
 *   the run was executing.
 * @param sinceDate The `since` timestamp passed to MOTN /changes for this run.
 *   Stored as coverage_since on INSERT; on UPDATE, only extended backward
 *   (LEAST of existing and new). This tracks the earliest change-feed window
 *   start, which bounds what observations can be claimed as 'monitored'.
 */
export async function advanceWatermark(
  db: Db,
  source: string,
  providerSlug: string,
  processedThrough: Date,
  sinceDate: Date,
): Promise<void> {
  await db.execute(sql`
    INSERT INTO refresh_watermarks (source, provider_slug, processed_through, coverage_since, updated_at)
    VALUES (${source}, ${providerSlug}, ${processedThrough}, ${sinceDate}, now())
    ON CONFLICT (source, provider_slug)
    DO UPDATE SET
      processed_through = EXCLUDED.processed_through,
      coverage_since    = LEAST(refresh_watermarks.coverage_since, EXCLUDED.coverage_since),
      updated_at        = now()
  `);
}

/**
 * Compute the `since` Unix timestamp to pass to MOTN /changes for a given
 * provider.
 *
 * Logic:
 *   1. Try the refresh_watermarks table first.
 *   2. If no watermark, fall back to the most recent COMPLETED ingestion job
 *      for this provider (initial_catalog_ingest or incremental_refresh).
 *   3. If no prior job, use DEFAULT_INITIAL_LOOKBACK_DAYS ago.
 *
 * Returns:
 *   { since, staleWarning } where staleWarning is true if the watermark is
 *   older than MAX_LOOKBACK_DAYS (caller should exit with code 3 rather than
 *   making potentially incomplete /changes queries).
 */
export async function getSinceForProvider(
  db: Db,
  source: string,
  providerSlug: string,
): Promise<{ since: number; staleWarning: boolean; source: "watermark" | "ingest_job" | "default" }> {
  const nowMs = Date.now();

  // 1. Try watermark
  const watermark = await getWatermark(db, source, providerSlug);
  if (watermark) {
    const ageMs = nowMs - watermark.getTime();
    const ageDays = ageMs / 86_400_000;
    const staleWarning = ageDays > MAX_LOOKBACK_DAYS;
    const since = Math.floor((watermark.getTime() - WATERMARK_OVERLAP_SECONDS * 1000) / 1000);
    return { since, staleWarning, source: "watermark" };
  }

  // 2. Fall back to most recent completed ingestion job for this provider.
  //    Identify provider-specific jobs by idempotency_key naming convention.
  const slugPattern = `%_${providerSlug}_%`;
  const result = await db.execute<{ completed_at: Date | string }>(sql`
    SELECT completed_at
    FROM   ingestion_jobs
    WHERE  source          = ${source}
      AND  status          = 'COMPLETED'
      AND  idempotency_key LIKE ${slugPattern}
    ORDER BY completed_at DESC
    LIMIT 1
  `);
  const row = result[0];
  if (row?.completed_at) {
    const completedAt =
      row.completed_at instanceof Date ? row.completed_at : new Date(row.completed_at);
    const ageMs = nowMs - completedAt.getTime();
    const ageDays = ageMs / 86_400_000;
    const staleWarning = ageDays > MAX_LOOKBACK_DAYS;
    // Start from completedAt minus overlap — a safe point within the processed window
    const since = Math.floor((completedAt.getTime() - WATERMARK_OVERLAP_SECONDS * 1000) / 1000);
    return { since, staleWarning, source: "ingest_job" };
  }

  // 3. No prior history — use the full lookback window
  const since = Math.floor((nowMs - DEFAULT_INITIAL_LOOKBACK_DAYS * 86_400_000) / 1000);
  return { since, staleWarning: false, source: "default" };
}
