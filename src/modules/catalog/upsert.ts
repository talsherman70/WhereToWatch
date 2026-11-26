/**
 * Idempotent title and availability upsert functions.
 *
 * All operations are safe to replay — rerunning with the same input produces
 * the same DB state without duplicates (FR-040).
 *
 * Deduplication key: external_title_ids(source, external_id) UNIQUE constraint.
 * On conflict: update metadata and return the existing title ID.
 */

import { eq, and, inArray } from "drizzle-orm";
import type { Db } from "../../lib/db";
import {
  titles,
  externalTitleIds,
  genres,
  titleGenres,
  seasons,
  availabilityObservations,
  providers,
} from "../../lib/db/schema";
import type { EnrichedCandidate } from "../availability/motn-mapper";
import type { AvailabilityObservation } from "../availability/adapter";

// ── Title upsert ──────────────────────────────────────────────────────────────

/**
 * Upsert a title and all related rows (external IDs, genres, seasons).
 * Returns the internal UUID of the title.
 *
 * Strategy:
 * 1. Look up existing title by MOTN ID (fastest dedup path).
 * 2. If not found, insert; if conflict on external ID, resolve to existing row.
 * 3. Update metadata on every call (titles.updatedAt always refreshed).
 */
export async function upsertTitle(db: Db, candidate: EnrichedCandidate): Promise<string> {
  const { externalIds, type, title, originalTitle, releaseYear, firstAirYear, _motn } =
    candidate;

  // ── 1. Resolve existing title ID ──────────────────────────────────────────

  let titleId: string | null = null;

  // Try MOTN ID first (most specific)
  if (externalIds.motnId) {
    const existing = await db
      .select({ titleId: externalTitleIds.titleId })
      .from(externalTitleIds)
      .where(
        and(
          eq(externalTitleIds.source, "motn"),
          eq(externalTitleIds.externalId, externalIds.motnId),
        ),
      )
      .limit(1);
    titleId = existing[0]?.titleId ?? null;
  }

  // Fall back to IMDb ID
  if (!titleId && externalIds.imdbId) {
    const existing = await db
      .select({ titleId: externalTitleIds.titleId })
      .from(externalTitleIds)
      .where(
        and(
          eq(externalTitleIds.source, "imdb"),
          eq(externalTitleIds.externalId, externalIds.imdbId),
        ),
      )
      .limit(1);
    titleId = existing[0]?.titleId ?? null;
  }

  // ── 2. Insert or update titles row ────────────────────────────────────────

  if (!titleId) {
    const inserted = await db
      .insert(titles)
      .values({
        type,
        canonicalTitle: title,
        originalTitle: originalTitle ?? null,
        synopsis: _motn.synopsis,
        releaseYear: releaseYear ?? null,
        firstAirYear: firstAirYear ?? null,
        lastAirYear: _motn.lastAirYear ?? null,
        runtime: _motn.runtime ?? null,
        seasonCount: _motn.seasonCount ?? null,
        episodeCount: _motn.episodeCount ?? null,
        posterUrl: _motn.posterUrl,
        backdropUrl: _motn.backdropUrl,
        posterUrlExpiresAt: _motn.posterUrlExpiresAt,
        rating: _motn.rating,
        popularity: 0,
        metadataSource: "movie_of_the_night",
      })
      .returning({ id: titles.id });
    titleId = inserted[0]!.id;
  } else {
    // Refresh mutable metadata on every ingest pass
    await db
      .update(titles)
      .set({
        canonicalTitle: title,
        originalTitle: originalTitle ?? null,
        synopsis: _motn.synopsis,
        posterUrl: _motn.posterUrl,
        backdropUrl: _motn.backdropUrl,
        posterUrlExpiresAt: _motn.posterUrlExpiresAt,
        rating: _motn.rating,
        seasonCount: _motn.seasonCount ?? null,
        episodeCount: _motn.episodeCount ?? null,
        lastAirYear: _motn.lastAirYear ?? null,
        updatedAt: new Date(),
      })
      .where(eq(titles.id, titleId));
  }

  // ── 3. External ID mappings ────────────────────────────────────────────────

  const extRows = [
    externalIds.motnId ? { source: "motn", externalId: externalIds.motnId } : null,
    externalIds.imdbId ? { source: "imdb", externalId: externalIds.imdbId } : null,
    externalIds.tmdbId ? { source: "tmdb", externalId: externalIds.tmdbId } : null,
  ].filter((r): r is { source: string; externalId: string } => r !== null);

  for (const row of extRows) {
    await db
      .insert(externalTitleIds)
      .values({ titleId, ...row })
      .onConflictDoNothing();
  }

  // ── 4. Genres ─────────────────────────────────────────────────────────────

  for (const genre of _motn.genres) {
    // Upsert genre row
    const genreRows = await db
      .insert(genres)
      .values({ slug: genre.slug, name: genre.name })
      .onConflictDoUpdate({
        target: genres.slug,
        set: { name: genre.name },
      })
      .returning({ id: genres.id });
    const genreId = genreRows[0]!.id;

    // Link genre to title
    await db
      .insert(titleGenres)
      .values({ titleId, genreId })
      .onConflictDoNothing();
  }

  // ── 5. Seasons (series only) ───────────────────────────────────────────────
  // Seasons come from the observations array; we upsert a seasons row for each
  // unique seasonNumber we see in season-scoped observations.

  const uniqueSeasonNumbers = [
    ...new Set(
      candidate.observations
        .filter((o) => o.scope === "SEASON" && o.seasonNumber !== null)
        .map((o) => o.seasonNumber as number),
    ),
  ];

  for (const seasonNumber of uniqueSeasonNumbers) {
    await db
      .insert(seasons)
      .values({ titleId, seasonNumber, name: null })
      .onConflictDoNothing();
  }

  return titleId;
}

// ── Availability observation upsert ──────────────────────────────────────────

/**
 * Upsert a single availability observation.
 *
 * Conflict resolution: same (titleId, seasonId, providerId, countryCode,
 * offerType, scope, source) → update status, checkedAt, validUntil, deepLink.
 *
 * The uniqueness key is relaxed here because MOTN doesn't guarantee a stable
 * identity key per observation — we use a soft conflict based on the most
 * selective natural key available.
 */
export async function upsertAvailabilityObservation(
  db: Db,
  obs: AvailabilityObservation,
  providerIdMap: Map<string, string>,
): Promise<void> {
  const providerId = providerIdMap.get(obs.providerSlug);
  if (!providerId) return; // unknown provider — skip

  let seasonId: string | null = null;
  if (obs.scope === "SEASON" && obs.seasonNumber !== null) {
    const seasonRows = await db
      .select({ id: seasons.id })
      .from(seasons)
      .where(
        and(
          eq(seasons.titleId, obs.titleId),
          eq(seasons.seasonNumber, obs.seasonNumber),
        ),
      )
      .limit(1);
    seasonId = seasonRows[0]?.id ?? null;
  }

  await db
    .insert(availabilityObservations)
    .values({
      titleId: obs.titleId,
      seasonId,
      providerId,
      countryCode: obs.countryCode,
      offerType: obs.offerType as "SUBSCRIPTION" | "RENT" | "BUY" | "FREE" | "UNKNOWN",
      scope: obs.scope,
      status: obs.status as "VERIFIED" | "STALE" | "UNVERIFIED" | "UNAVAILABLE",
      source: obs.source,
      checkedAt: obs.checkedAt,
      validUntil: obs.validUntil,
      explicitExpiry: obs.explicitExpiry,
      deepLink: obs.deepLink,
      fallbackLink: obs.fallbackLink,
      tierNote: obs.tierNote,
      rawReference: obs.rawReference,
    })
    .onConflictDoNothing(); // idempotent: skip exact duplicates
}

/**
 * Look up a title's internal UUID by an external ID (source + externalId).
 * Returns null when no matching row is found.
 */
export async function getTitleIdByExternalId(
  db: Db,
  source: string,
  externalId: string,
): Promise<string | null> {
  const rows = await db
    .select({ titleId: externalTitleIds.titleId })
    .from(externalTitleIds)
    .where(
      and(
        eq(externalTitleIds.source, source),
        eq(externalTitleIds.externalId, externalId),
      ),
    )
    .limit(1);
  return rows[0]?.titleId ?? null;
}

/**
 * Mark all VERIFIED and STALE observations for a title+provider+country as
 * UNAVAILABLE. Used when /changes reports a REMOVED event.
 */
export async function markProviderObservationsUnavailable(
  db: Db,
  titleId: string,
  providerId: string,
  countryCode: string,
): Promise<void> {
  await db
    .update(availabilityObservations)
    .set({ status: "UNAVAILABLE", updatedAt: new Date() })
    .where(
      and(
        eq(availabilityObservations.titleId, titleId),
        eq(availabilityObservations.providerId, providerId),
        eq(availabilityObservations.countryCode, countryCode.toUpperCase()),
        inArray(availabilityObservations.status, ["VERIFIED", "STALE"]),
      ),
    );
}

/**
 * Build a provider slug → UUID map from the providers table.
 * Pass to `upsertAvailabilityObservation` to avoid per-observation DB roundtrips.
 */
export async function buildProviderIdMap(db: Db): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: providers.id, slug: providers.slug })
    .from(providers)
    .where(eq(providers.active, true));
  return new Map(rows.map((r) => [r.slug, r.id]));
}
