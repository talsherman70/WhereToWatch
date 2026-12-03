/**
 * Paginated browse queries for subscription-eligible titles.
 *
 * Uses cursor-based pagination on (popularity DESC, id DESC) for stable ordering.
 * Applies server-side eligibility filter: SUBSCRIPTION offer, VERIFIED/STALE status,
 * matching provider IDs and country code.
 *
 * SPEC FR-012: STALE observations are eligible but callers must surface warnings.
 * SPEC FR-014: Series-level observations do not imply season availability.
 */

import { unstable_cache } from "next/cache";
import { and, desc, eq, exists, inArray, lt, not, or, sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import {
  availabilityObservations,
  genres,
  providers,
  seasons,
  titleGenres,
  titles,
  userTitleStates,
} from "../../lib/db/schema";
import {
  computeConfidence,
  fetchProviderWatermarks,
  getFreshnessConfig,
  type AvailabilityConfidence,
} from "./freshness";

// ── Cursor ─────────────────────────────────────────────────────────────────

interface BrowseCursor {
  popularity: number;
  id: string;
}

export function encodeCursor(cursor: BrowseCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

export function decodeCursor(encoded: string): BrowseCursor | null {
  try {
    const raw = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown;
    if (
      raw !== null &&
      typeof raw === "object" &&
      "popularity" in raw &&
      "id" in raw &&
      typeof (raw as Record<string, unknown>).popularity === "number" &&
      typeof (raw as Record<string, unknown>).id === "string"
    ) {
      return raw as BrowseCursor;
    }
  } catch {
    // fall through
  }
  return null;
}

// ── Types ──────────────────────────────────────────────────────────────────

export interface BrowseParams {
  providerIds: string[];
  countryCode: string;
  type?: "MOVIE" | "SERIES";
  genreSlug?: string;
  cursor?: string;
  limit: number;
  /** When set, titles the user has hidden are excluded from results. */
  hiddenByUser?: string;
}

export interface TitleAvailabilityItem {
  providerId: string;
  providerSlug: string;
  status: "VERIFIED" | "STALE";
  scope: "TITLE" | "SEASON";
  checkedAt: Date;
  /**
   * Three-tier freshness confidence (M6-C, correction #1).
   * 'verified'  — Directly observed within the direct TTL.
   * 'monitored' — Change-feed confirmed still present (no REMOVED event) within the feed TTL.
   * 'stale'     — Neither condition satisfied; show with explicit warning.
   */
  confidence: AvailabilityConfidence;
}

export interface TitleListItem {
  id: string;
  type: "MOVIE" | "SERIES";
  canonicalTitle: string;
  originalTitle: string | null;
  releaseYear: number | null;
  firstAirYear: number | null;
  seasonCount: number | null;
  runtime: number | null;
  posterUrl: string | null;
  rating: number | null;
  popularity: number;
  genres: string[];
  availability: TitleAvailabilityItem[];
}

export interface BrowseResult {
  items: TitleListItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

// ── Title detail types ─────────────────────────────────────────────────────

export interface SeasonAvailabilityItem {
  providerId: string;
  providerSlug: string;
  status: "VERIFIED" | "STALE";
  checkedAt: Date;
  validUntil: Date | null;
  deepLink: string | null;
  fallbackLink: string | null;
  confidence: AvailabilityConfidence;
}

export interface SeasonDetail {
  id: string;
  seasonNumber: number;
  name: string | null;
  firstAirYear: number | null;
  lastAirYear: number | null;
  availability: SeasonAvailabilityItem[];
}

export interface TitleAvailabilityDetail {
  providerId: string;
  providerSlug: string;
  providerDisplayName: string;
  status: "VERIFIED" | "STALE";
  scope: "TITLE" | "SEASON";
  checkedAt: Date;
  validUntil: Date | null;
  deepLink: string | null;
  fallbackLink: string | null;
  tierNote: string | null;
  confidence: AvailabilityConfidence;
}

export interface TitleDetailItem extends TitleListItem {
  synopsis: string | null;
  backdropUrl: string | null;
  episodeCount: number | null;
  titleAvailability: TitleAvailabilityDetail[];
  seasonDetail: SeasonDetail[];
}

// ── Core eligibility subquery ──────────────────────────────────────────────

function eligibilitySubquery(
  db: Db,
  titleIdRef: typeof titles.id,
  providerIds: string[],
  countryCode: string,
) {
  return exists(
    db
      .select({ x: sql<number>`1` })
      .from(availabilityObservations)
      .where(
        and(
          eq(availabilityObservations.titleId, titleIdRef),
          eq(availabilityObservations.offerType, "SUBSCRIPTION"),
          inArray(availabilityObservations.status, ["VERIFIED", "STALE"]),
          eq(availabilityObservations.countryCode, countryCode.toUpperCase()),
          inArray(availabilityObservations.providerId, providerIds),
        ),
      ),
  );
}

// ── Browse ─────────────────────────────────────────────────────────────────

/**
 * Returns a paginated list of subscription-eligible titles, ordered by popularity DESC.
 * Each item includes inline availability for the requested providers.
 */
export async function browseEligibleTitles(
  db: Db,
  params: BrowseParams,
): Promise<BrowseResult> {
  const { providerIds, countryCode, type, genreSlug, cursor, limit, hiddenByUser } = params;

  if (providerIds.length === 0) return { items: [], nextCursor: null, hasMore: false };

  const decoded = cursor ? decodeCursor(cursor) : null;

  // Cursor condition: items after the last seen (popularity DESC, id DESC)
  const cursorCondition =
    decoded !== null
      ? or(
          lt(titles.popularity, decoded.popularity),
          and(eq(titles.popularity, decoded.popularity), lt(titles.id, decoded.id)),
        )
      : undefined;

  const typeCondition = type ? eq(titles.type, type) : undefined;

  const genreCondition = genreSlug
    ? exists(
        db
          .select({ x: sql<number>`1` })
          .from(titleGenres)
          .innerJoin(genres, eq(genres.id, titleGenres.genreId))
          .where(
            and(eq(titleGenres.titleId, titles.id), eq(genres.slug, genreSlug)),
          ),
      )
    : undefined;

  // Exclude titles the authenticated user has explicitly hidden
  const hiddenCondition = hiddenByUser
    ? not(
        exists(
          db
            .select({ x: sql<number>`1` })
            .from(userTitleStates)
            .where(
              and(
                eq(userTitleStates.userId, hiddenByUser),
                eq(userTitleStates.titleId, titles.id),
                eq(userTitleStates.hidden, true),
              ),
            ),
        ),
      )
    : undefined;

  // Fetch limit+1 to detect hasMore
  const rows = await db
    .select({
      id: titles.id,
      type: titles.type,
      canonicalTitle: titles.canonicalTitle,
      originalTitle: titles.originalTitle,
      releaseYear: titles.releaseYear,
      firstAirYear: titles.firstAirYear,
      seasonCount: titles.seasonCount,
      runtime: titles.runtime,
      posterUrl: titles.posterUrl,
      rating: titles.rating,
      popularity: titles.popularity,
    })
    .from(titles)
    .where(
      and(
        eligibilitySubquery(db, titles.id, providerIds, countryCode),
        typeCondition,
        genreCondition,
        cursorCondition,
        hiddenCondition,
      ),
    )
    .orderBy(desc(titles.popularity), desc(titles.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  if (pageRows.length === 0) return { items: [], nextCursor: null, hasMore: false };

  const titleIds = pageRows.map((r) => r.id);

  // Batch fetch genres and availability in parallel (independent queries)
  const [genreRows, availRows] = await Promise.all([
    db
      .select({
        titleId: titleGenres.titleId,
        genreName: genres.name,
      })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(inArray(titleGenres.titleId, titleIds)),
    db
      .select({
        titleId: availabilityObservations.titleId,
        providerId: availabilityObservations.providerId,
        providerSlug: providers.slug,
        status: availabilityObservations.status,
        scope: availabilityObservations.scope,
        checkedAt: availabilityObservations.checkedAt,
        validUntil: availabilityObservations.validUntil,
        explicitExpiry: availabilityObservations.explicitExpiry,
      })
      .from(availabilityObservations)
      .innerJoin(providers, eq(providers.id, availabilityObservations.providerId))
      .where(
        and(
          inArray(availabilityObservations.titleId, titleIds),
          eq(availabilityObservations.offerType, "SUBSCRIPTION"),
          inArray(availabilityObservations.status, ["VERIFIED", "STALE"]),
          eq(availabilityObservations.countryCode, countryCode.toUpperCase()),
          inArray(availabilityObservations.providerId, providerIds),
        ),
      ),
  ]);

  // Fetch change-feed watermarks for confidence computation
  const providerSlugs = [...new Set(availRows.map((a) => a.providerSlug))];
  const watermarkMap = await fetchProviderWatermarks(db, providerSlugs);
  const freshnessConfig = getFreshnessConfig();

  // Group by titleId
  const genresByTitle = new Map<string, string[]>();
  for (const g of genreRows) {
    const existing = genresByTitle.get(g.titleId) ?? [];
    existing.push(g.genreName);
    genresByTitle.set(g.titleId, existing);
  }

  // Deduplicate availability by titleId+providerId (keep best status: VERIFIED > STALE)
  const availByTitle = new Map<string, Map<string, TitleAvailabilityItem>>();
  for (const a of availRows) {
    const byProvider = availByTitle.get(a.titleId) ?? new Map<string, TitleAvailabilityItem>();
    const existing = byProvider.get(a.providerId);
    // Prefer VERIFIED over STALE for the same provider
    if (!existing || (existing.status === "STALE" && a.status === "VERIFIED")) {
      const wm = watermarkMap.get(a.providerSlug) ?? null;
      byProvider.set(a.providerId, {
        providerId: a.providerId,
        providerSlug: a.providerSlug,
        status: a.status as "VERIFIED" | "STALE",
        scope: a.scope as "TITLE" | "SEASON",
        checkedAt: a.checkedAt,
        confidence: computeConfidence(
          a.status as "VERIFIED" | "STALE",
          a.checkedAt,
          a.explicitExpiry ? a.validUntil : null,
          wm?.processedThrough ?? null,
          freshnessConfig,
          new Date(),
          wm?.coverageSince ?? null,
        ),
      });
    }
    availByTitle.set(a.titleId, byProvider);
  }

  const items: TitleListItem[] = pageRows.map((row) => ({
    ...row,
    popularity: row.popularity ?? 0,
    genres: genresByTitle.get(row.id) ?? [],
    availability: Array.from(availByTitle.get(row.id)?.values() ?? []),
  }));

  const lastItem = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastItem
      ? encodeCursor({ popularity: lastItem.popularity ?? 0, id: lastItem.id })
      : null;

  return { items, nextCursor, hasMore };
}

// ── Title detail ────────────────────────────────────────────────────────────

/**
 * Returns full title detail including synopsis, seasons, and per-provider
 * availability detail (deep links, tier notes, freshness).
 *
 * Returns null when the title is not eligible for the given providers/country.
 */
export async function getTitleDetail(
  db: Db,
  titleId: string,
  providerIds: string[],
  countryCode: string,
): Promise<TitleDetailItem | null> {
  if (providerIds.length === 0) return null;

  const titleRows = await db
    .select()
    .from(titles)
    .where(eq(titles.id, titleId))
    .limit(1);

  const title = titleRows[0];
  if (!title) return null;

  // Verify eligibility
  const eligCheck = await db
    .select({ x: sql<number>`1` })
    .from(availabilityObservations)
    .where(
      and(
        eq(availabilityObservations.titleId, titleId),
        eq(availabilityObservations.offerType, "SUBSCRIPTION"),
        inArray(availabilityObservations.status, ["VERIFIED", "STALE"]),
        eq(availabilityObservations.countryCode, countryCode.toUpperCase()),
        inArray(availabilityObservations.providerId, providerIds),
      ),
    )
    .limit(1);

  if (eligCheck.length === 0) return null;

  // Fetch genres, availability, and seasons in parallel (all independent after eligCheck)
  const [genreRows, obsRows, seasonRows] = await Promise.all([
    db
      .select({ genreName: genres.name })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(eq(titleGenres.titleId, titleId)),
    db
      .select({
        id: availabilityObservations.id,
        seasonId: availabilityObservations.seasonId,
        providerId: availabilityObservations.providerId,
        providerSlug: providers.slug,
        providerDisplayName: providers.displayName,
        scope: availabilityObservations.scope,
        status: availabilityObservations.status,
        checkedAt: availabilityObservations.checkedAt,
        validUntil: availabilityObservations.validUntil,
        explicitExpiry: availabilityObservations.explicitExpiry,
        deepLink: availabilityObservations.deepLink,
        fallbackLink: availabilityObservations.fallbackLink,
        tierNote: availabilityObservations.tierNote,
      })
      .from(availabilityObservations)
      .innerJoin(providers, eq(providers.id, availabilityObservations.providerId))
      .where(
        and(
          eq(availabilityObservations.titleId, titleId),
          eq(availabilityObservations.offerType, "SUBSCRIPTION"),
          inArray(availabilityObservations.status, ["VERIFIED", "STALE"]),
          eq(availabilityObservations.countryCode, countryCode.toUpperCase()),
          inArray(availabilityObservations.providerId, providerIds),
        ),
      ),
    db
      .select({
        id: seasons.id,
        seasonNumber: seasons.seasonNumber,
        name: seasons.name,
        firstAirYear: seasons.firstAirYear,
        lastAirYear: seasons.lastAirYear,
      })
      .from(seasons)
      .where(eq(seasons.titleId, titleId))
      .orderBy(seasons.seasonNumber),
  ]);

  // Fetch change-feed watermarks for confidence computation
  const detailProviderSlugs = [...new Set(obsRows.map((o) => o.providerSlug))];
  const detailWatermarkMap = await fetchProviderWatermarks(db, detailProviderSlugs);
  const detailFreshnessConfig = getFreshnessConfig();

  // Build title-level availability (scope = TITLE, deduplicated by provider)
  const titleObsMap = new Map<string, TitleAvailabilityDetail>();
  const seasonObsMap = new Map<string, TitleAvailabilityDetail[]>();

  for (const obs of obsRows) {
    const wm = detailWatermarkMap.get(obs.providerSlug) ?? null;
    const item: TitleAvailabilityDetail = {
      providerId: obs.providerId,
      providerSlug: obs.providerSlug,
      providerDisplayName: obs.providerDisplayName,
      status: obs.status as "VERIFIED" | "STALE",
      scope: obs.scope as "TITLE" | "SEASON",
      checkedAt: obs.checkedAt,
      validUntil: obs.validUntil,
      deepLink: obs.deepLink,
      fallbackLink: obs.fallbackLink,
      tierNote: obs.tierNote,
      confidence: computeConfidence(
        obs.status as "VERIFIED" | "STALE",
        obs.checkedAt,
        obs.explicitExpiry ? obs.validUntil : null,
        wm?.processedThrough ?? null,
        detailFreshnessConfig,
        new Date(),
        wm?.coverageSince ?? null,
      ),
    };

    if (obs.scope === "TITLE") {
      const existing = titleObsMap.get(obs.providerId);
      if (!existing || (existing.status === "STALE" && obs.status === "VERIFIED")) {
        titleObsMap.set(obs.providerId, item);
      }
    } else if (obs.seasonId) {
      const arr = seasonObsMap.get(obs.seasonId) ?? [];
      arr.push(item);
      seasonObsMap.set(obs.seasonId, arr);
    }
  }

  const seasonDetail: SeasonDetail[] = seasonRows.map((s) => ({
    id: s.id,
    seasonNumber: s.seasonNumber,
    name: s.name,
    firstAirYear: s.firstAirYear,
    lastAirYear: s.lastAirYear,
    availability: (seasonObsMap.get(s.id) ?? []).map((o) => ({
      providerId: o.providerId,
      providerSlug: o.providerSlug,
      status: o.status,
      checkedAt: o.checkedAt,
      validUntil: o.validUntil,
      deepLink: o.deepLink,
      fallbackLink: o.fallbackLink,
      confidence: o.confidence,
    })),
  }));

  // For list-view compatibility, build TitleAvailabilityItem[] from title-level obs
  const availability: TitleAvailabilityItem[] = Array.from(titleObsMap.values()).map((o) => ({
    providerId: o.providerId,
    providerSlug: o.providerSlug,
    status: o.status,
    scope: o.scope,
    checkedAt: o.checkedAt,
    confidence: o.confidence,
  }));

  // If no title-level obs, synthesize from season obs for providers with any season
  if (availability.length === 0 && obsRows.length > 0) {
    const seenProviders = new Set<string>();
    for (const obs of obsRows) {
      if (!seenProviders.has(obs.providerId)) {
        seenProviders.add(obs.providerId);
        availability.push({
          providerId: obs.providerId,
          providerSlug: obs.providerSlug,
          status: obs.status as "VERIFIED" | "STALE",
          scope: "SEASON",
          checkedAt: obs.checkedAt,
          confidence: computeConfidence(
            obs.status as "VERIFIED" | "STALE",
            obs.checkedAt,
            obs.explicitExpiry ? obs.validUntil : null,
            detailWatermarkMap.get(obs.providerSlug)?.processedThrough ?? null,
            detailFreshnessConfig,
            new Date(),
            detailWatermarkMap.get(obs.providerSlug)?.coverageSince ?? null,
          ),
        });
      }
    }
  }

  return {
    id: title.id,
    type: title.type,
    canonicalTitle: title.canonicalTitle,
    originalTitle: title.originalTitle,
    synopsis: title.synopsis,
    releaseYear: title.releaseYear,
    firstAirYear: title.firstAirYear,
    seasonCount: title.seasonCount,
    runtime: title.runtime,
    episodeCount: title.episodeCount,
    backdropUrl: title.backdropUrl,
    posterUrl: title.posterUrl,
    rating: title.rating,
    popularity: title.popularity ?? 0,
    genres: genreRows.map((g) => g.genreName),
    availability,
    titleAvailability: Array.from(titleObsMap.values()),
    seasonDetail,
  };
}

// ── Genre list ──────────────────────────────────────────────────────────────

export interface GenreItem {
  id: string;
  slug: string;
  name: string;
}

/** Returns all genres that have at least one eligible title for the given providers. */
export async function getActiveGenres(
  db: Db,
  providerIds: string[],
  countryCode: string,
): Promise<GenreItem[]> {
  if (providerIds.length === 0) return [];

  const rows = await db
    .selectDistinct({
      id: genres.id,
      slug: genres.slug,
      name: genres.name,
    })
    .from(genres)
    .innerJoin(titleGenres, eq(titleGenres.genreId, genres.id))
    .where(
      exists(
        db
          .select({ x: sql<number>`1` })
          .from(availabilityObservations)
          .where(
            and(
              eq(availabilityObservations.titleId, titleGenres.titleId),
              eq(availabilityObservations.offerType, "SUBSCRIPTION"),
              inArray(availabilityObservations.status, ["VERIFIED", "STALE"]),
              eq(availabilityObservations.countryCode, countryCode.toUpperCase()),
              inArray(availabilityObservations.providerId, providerIds),
            ),
          ),
      ),
    )
    .orderBy(genres.name);

  return rows;
}

/**
 * Cached version of `getActiveGenres`. Revalidates every 5 minutes.
 *
 * Uses Next.js Data Cache so results persist across requests within the same
 * deployment, eliminating the 850-1100ms DB round-trip on subsequent renders.
 * Cache key is derived from sorted providerIds + countryCode for stability.
 */
export const getActiveGenresCached = unstable_cache(
  async (providerIds: string[], countryCode: string): Promise<GenreItem[]> => {
    // Dynamic import avoids triggering DB singleton at module load time in tests
    const { getDb } = await import("../../lib/db");
    const db = getDb();
    return getActiveGenres(db, providerIds, countryCode);
  },
  ["active-genres"],
  { revalidate: 300 },
);
