/**
 * Three-tier availability confidence model (M6-C).
 *
 * Defines the freshness levels for availability observations:
 *   'verified'  — Directly observed within the configurable direct TTL.
 *   'monitored' — Change-feed synchronized within the configurable feed TTL;
 *                 no REMOVED event reported since initial verification.
 *   'stale'     — Neither condition satisfied. May be shown with an explicit
 *                 warning and last-checked timestamp (SPEC FR-012).
 *
 * Key design invariants:
 *
 * (Correction #3) Records do NOT become 'stale' because the direct verification
 * TTL expired. The direct TTL only determines 'verified' vs 'monitored'. STALE
 * db status is set only when MOTN's valid_until has passed (staleness sweep).
 * Recovery from STALE requires a new direct observation (EXPIRING event extends
 * valid_until, or ADDED event re-ingests the title).
 *
 * (Correction #4) 'monitored' never applies when valid_until has passed. A known
 * MOTN expiration date overrides change-feed silence — the license has expired
 * and must not be shown as available without new evidence.
 *
 * (Correction #5) checked_at is never advanced by this module. Only a new direct
 * observation (EXPIRING or ADDED event in the refresh worker) updates checked_at.
 *
 * (Correction #8 — MOTN change-feed completeness assumption)
 * This model assumes MOTN's /changes endpoint reliably reports ALL title removals
 * and expirations. If MOTN silently removes a title without a REMOVED event, it
 * will continue to show as 'monitored' rather than 'stale'. This assumption
 * cannot be verified without exhaustive cross-referencing. We document it here
 * and use 'monitored' (not 'confirmed') in UI labels to communicate this
 * uncertainty to users.
 *
 * Both TTLs are configurable:
 *   AVAILABILITY_REFRESH_TTL_DAYS=14   (direct verification window, default 14)
 *   AVAILABILITY_CHANGE_FEED_TTL_DAYS=7 (change-feed monitoring window, default 7)
 */

import { sql } from "drizzle-orm";
import type { Db } from "../../lib/db";

// ── Constants ────────────────────────────────────────────────────────────────

export const MOTN_SOURCE = "movie_of_the_night";

export const DEFAULT_DIRECT_TTL_DAYS = 14;
export const DEFAULT_CHANGE_FEED_TTL_DAYS = 7;

// ── Types ────────────────────────────────────────────────────────────────────

/**
 * Three-tier availability confidence level.
 *
 * 'verified'  — Directly observed within the direct TTL. The title was
 *               confirmed available on this provider within the past N days.
 *
 * 'monitored' — The title was directly verified in the past, and the change-feed
 *               has been successfully synchronized since then (within the feed
 *               TTL) without reporting a removal. We have not re-verified
 *               directly, but absence of a REMOVED event is treated as presence.
 *               IMPORTANT: This relies on MOTN's change-feed completeness
 *               (see module-level doc). The UI should use "monitored" not
 *               "confirmed" to signal this uncertainty.
 *
 * 'stale'     — Neither condition satisfied. The availability may be outdated.
 *               Must be shown with an explicit warning and last-checked
 *               timestamp (SPEC FR-012).
 */
export type AvailabilityConfidence = "verified" | "monitored" | "stale";

export interface FreshnessConfig {
  /** Days after checked_at during which an observation is "directly verified". */
  directTtlDays: number;
  /**
   * Days after refresh_watermarks.processed_through during which the provider's
   * change-feed sync is considered current. If the last successful full sync is
   * older than this, 'monitored' cannot be claimed.
   */
  changeFeedTtlDays: number;
}

// ── Config ───────────────────────────────────────────────────────────────────

/**
 * Returns freshness TTL config from environment variables.
 * Falls back to defaults if variables are absent or invalid.
 */
export function getFreshnessConfig(): FreshnessConfig {
  const directEnv = Number(
    process.env.AVAILABILITY_REFRESH_TTL_DAYS ?? String(DEFAULT_DIRECT_TTL_DAYS),
  );
  const feedEnv = Number(
    process.env.AVAILABILITY_CHANGE_FEED_TTL_DAYS ?? String(DEFAULT_CHANGE_FEED_TTL_DAYS),
  );
  return {
    directTtlDays: isNaN(directEnv) || directEnv <= 0 ? DEFAULT_DIRECT_TTL_DAYS : directEnv,
    changeFeedTtlDays: isNaN(feedEnv) || feedEnv <= 0 ? DEFAULT_CHANGE_FEED_TTL_DAYS : feedEnv,
  };
}

// ── Core computation ─────────────────────────────────────────────────────────

/**
 * Computes the confidence level for a single availability observation.
 *
 * Pure function (no I/O) for full testability.
 *
 * @param status          - The observation's current DB status.
 * @param checkedAt       - When MOTN last directly verified this availability.
 *                          Never advanced by change-feed data alone (correction #5).
 * @param validUntil      - MOTN-provided license expiration date, or null if not
 *                          known. When set and in the past, this takes precedence
 *                          over change-feed silence (correction #4).
 * @param watermark       - run_start_time of the last fully completed change-feed
 *                          refresh for this provider (from refresh_watermarks
 *                          .processed_through), or null if no sync has completed.
 * @param config          - TTL configuration from getFreshnessConfig().
 * @param now             - Reference timestamp (injectable for deterministic tests).
 * @param coverageSince   - Earliest `since` timestamp ever used in a completed
 *                          change-feed run for this provider (from refresh_watermarks
 *                          .coverage_since), or null if no run has completed.
 *                          'monitored' requires coverageSince ≤ checkedAt + directTtlDays,
 *                          meaning continuous feed coverage began before the direct TTL
 *                          expired. null is treated conservatively (→ 'stale').
 */
export function computeConfidence(
  status: "VERIFIED" | "STALE" | "UNAVAILABLE" | "UNVERIFIED",
  checkedAt: Date,
  validUntil: Date | null,
  watermark: Date | null,
  config: FreshnessConfig,
  now: Date = new Date(),
  coverageSince: Date | null = null,
): AvailabilityConfidence {
  // Non-VERIFIED observations are never 'verified' or 'monitored'.
  //   STALE:       valid_until has passed (set by runStalenessSweep).
  //   UNAVAILABLE: title was removed via REMOVED event.
  //   UNVERIFIED:  no confirmed availability yet.
  if (status !== "VERIFIED") {
    return "stale";
  }

  // Known MOTN expiration date takes precedence over change-feed silence.
  // Even if no REMOVED event was received, we must not show a title whose
  // license has explicitly expired as 'monitored' (correction #4).
  if (validUntil !== null && validUntil <= now) {
    return "stale";
  }

  // Within the direct verification window — the most authoritative freshness.
  const directTtlMs = config.directTtlDays * 86_400_000;
  if (now.getTime() - checkedAt.getTime() <= directTtlMs) {
    return "verified";
  }

  // Outside direct TTL — check change-feed coverage.
  //
  // Three conditions must ALL hold for 'monitored':
  //
  //   1. Watermark is recent: processed_through > now - changeFeedTtlDays.
  //      If the last successful sync was more than changeFeedTtlDays ago, the
  //      feed is considered stale and cannot support 'monitored' confidence.
  //
  //   2. Watermark covers the observation: processed_through > checked_at.
  //      Ensures the change-feed has seen all events SINCE the initial direct
  //      verification. Without this condition, a fresh watermark from before an
  //      older observation was checked would incorrectly imply coverage.
  //
  //   3. Continuous coverage since direct-TTL expiry: coverageSince ≤ checkedAt + directTtlDays.
  //      The earliest change-feed `since` ever used must be ≤ when the direct TTL
  //      expired for this observation. This prevents granting 'monitored' when the
  //      feed only started recently and has a gap before it (e.g. feed started
  //      14 days ago but the observation is 60 days old — the period from 60→14
  //      days ago was never queried). null is treated conservatively: no coverage
  //      established → 'stale'.
  if (watermark !== null) {
    const feedTtlMs = config.changeFeedTtlDays * 86_400_000;
    const watermarkAgeMs = now.getTime() - watermark.getTime();
    if (watermarkAgeMs <= feedTtlMs && watermark > checkedAt) {
      const coverageThresholdMs = checkedAt.getTime() + directTtlMs;
      if (coverageSince !== null && coverageSince.getTime() <= coverageThresholdMs) {
        return "monitored";
      }
    }
  }

  return "stale";
}

// ── DB helper ─────────────────────────────────────────────────────────────────

/**
 * Per-provider watermark context returned by fetchProviderWatermarks().
 * Both fields are passed to computeConfidence() to determine confidence.
 */
export interface ProviderWatermark {
  /** run_start_time of the last fully completed change-feed refresh. */
  processedThrough: Date;
  /**
   * Earliest `since` timestamp ever used in a completed refresh for this provider.
   * null until the first successful cron run writes it.
   * computeConfidence() treats null as "coverage not established" → 'stale'.
   */
  coverageSince: Date | null;
}

/**
 * Fetches change-feed watermarks for a set of provider slugs from the DB.
 *
 * Returns a Map<providerSlug, ProviderWatermark>. Providers with no watermark
 * row are absent from the map; callers use `?? null` and pass both
 * processedThrough and coverageSince to computeConfidence().
 *
 * Requires migration 0005 (refresh_watermarks table). The browse and upsert
 * paths already hard-depend on other 0005 columns (explicit_expiry), so this
 * table is guaranteed to exist whenever this function is reachable in production.
 */
export async function fetchProviderWatermarks(
  db: Db,
  providerSlugs: string[],
): Promise<Map<string, ProviderWatermark>> {
  if (providerSlugs.length === 0) return new Map();

  const slugLiteral = `{${providerSlugs.join(",")}}`;

  const rows = await db.execute<{
    provider_slug: string;
    processed_through: string | Date;
    coverage_since: string | Date | null;
  }>(sql`
    SELECT provider_slug, processed_through, coverage_since
    FROM refresh_watermarks
    WHERE source        = ${MOTN_SOURCE}
      AND provider_slug = ANY(${slugLiteral}::text[])
  `);

  const map = new Map<string, ProviderWatermark>();
  for (const row of rows) {
    const pt =
      row.processed_through instanceof Date
        ? row.processed_through
        : new Date(String(row.processed_through));
    const cs = row.coverage_since
      ? row.coverage_since instanceof Date
        ? row.coverage_since
        : new Date(String(row.coverage_since))
      : null;
    map.set(row.provider_slug, { processedThrough: pt, coverageSince: cs });
  }
  return map;
}
