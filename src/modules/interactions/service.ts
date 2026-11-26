/**
 * Interactions service — title state and rating operations.
 *
 * Covers watchlist, watched, hidden flags (FR-035) and 1–5 star ratings with
 * optional review text (FR-034).
 *
 * Security: every function requires a verified userId and includes it in every
 * WHERE clause. The service role DB connection bypasses RLS; application-layer
 * ownership checks here are the primary enforcement mechanism.
 *
 * Not covered here (Checkpoint C): interaction event recording (POST /api/events)
 * which requires tracking consent before writing.
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../../lib/db";
import {
  availabilityObservations,
  genres,
  providers,
  titleGenres,
  titles,
  userRatings,
  userTitleStates,
} from "../../lib/db/schema";
import type { TitleListItem, TitleAvailabilityItem } from "../catalog/browse";
import {
  computeConfidence,
  fetchProviderWatermarks,
  getFreshnessConfig,
} from "../catalog/freshness";

// ── Types ───────────────────────────────────────────────────────────────────

export interface TitleStateRow {
  userId: string;
  titleId: string;
  watchlisted: boolean;
  watched: boolean;
  hidden: boolean;
  updatedAt: Date;
}

/**
 * Partial update for user_title_states.
 * Only the fields present in the patch are changed; others are left as-is.
 * At least one field must be provided (enforced at API layer).
 */
export interface TitleStatePatch {
  watchlisted?: boolean;
  watched?: boolean;
  hidden?: boolean;
}

export interface RatingRow {
  userId: string;
  titleId: string;
  stars: number;
  reviewText: string | null;
  updatedAt: Date;
}

// ── Title state ──────────────────────────────────────────────────────────────

/**
 * Upserts the user's title state with PATCH semantics.
 * If no row exists, creates one with the patch values (others default to false).
 * If a row exists, updates only the fields present in patch.
 */
export async function setTitleState(
  db: Db,
  userId: string,
  titleId: string,
  patch: TitleStatePatch,
): Promise<void> {
  const now = new Date();

  // Build only the fields to update on conflict (PATCH semantics)
  const conflictSet: Partial<typeof userTitleStates.$inferInsert> = {
    updatedAt: now,
  };
  if (patch.watchlisted !== undefined) conflictSet.watchlisted = patch.watchlisted;
  if (patch.watched !== undefined) conflictSet.watched = patch.watched;
  if (patch.hidden !== undefined) conflictSet.hidden = patch.hidden;

  await db
    .insert(userTitleStates)
    .values({
      userId,
      titleId,
      watchlisted: patch.watchlisted ?? false,
      watched: patch.watched ?? false,
      hidden: patch.hidden ?? false,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [userTitleStates.userId, userTitleStates.titleId],
      set: conflictSet,
    });
}

/**
 * Returns the user's title state row, or null if no row exists.
 */
export async function getTitleState(
  db: Db,
  userId: string,
  titleId: string,
): Promise<TitleStateRow | null> {
  const rows = await db
    .select({
      userId: userTitleStates.userId,
      titleId: userTitleStates.titleId,
      watchlisted: userTitleStates.watchlisted,
      watched: userTitleStates.watched,
      hidden: userTitleStates.hidden,
      updatedAt: userTitleStates.updatedAt,
    })
    .from(userTitleStates)
    .where(
      and(eq(userTitleStates.userId, userId), eq(userTitleStates.titleId, titleId)),
    );

  return rows[0] ?? null;
}

/**
 * Batch-fetches title states for a list of titleIds.
 * Returns a Map keyed by titleId. Missing rows are absent from the map.
 */
export async function getUserTitleStates(
  db: Db,
  userId: string,
  titleIds: string[],
): Promise<Map<string, TitleStateRow>> {
  if (titleIds.length === 0) return new Map();

  const rows = await db
    .select({
      userId: userTitleStates.userId,
      titleId: userTitleStates.titleId,
      watchlisted: userTitleStates.watchlisted,
      watched: userTitleStates.watched,
      hidden: userTitleStates.hidden,
      updatedAt: userTitleStates.updatedAt,
    })
    .from(userTitleStates)
    .where(
      and(
        eq(userTitleStates.userId, userId),
        inArray(userTitleStates.titleId, titleIds),
      ),
    );

  return new Map(rows.map((r) => [r.titleId, r]));
}

// ── Ratings ─────────────────────────────────────────────────────────────────

/**
 * Upserts a rating (1–5 stars, optional review text).
 *
 * Stars range is enforced at the API layer via Zod and by the DB CHECK constraint.
 * Review text is stored as-is; it is never interpreted by any AI pipeline in MVP.
 */
export async function setRating(
  db: Db,
  userId: string,
  titleId: string,
  stars: 1 | 2 | 3 | 4 | 5,
  reviewText?: string | null,
): Promise<void> {
  const now = new Date();

  await db
    .insert(userRatings)
    .values({
      userId,
      titleId,
      stars,
      reviewText: reviewText ?? null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [userRatings.userId, userRatings.titleId],
      set: {
        stars,
        reviewText: reviewText ?? null,
        updatedAt: now,
      },
    });
}

/**
 * Removes the user's rating for a title. Idempotent — no error if no row exists.
 */
export async function deleteRating(
  db: Db,
  userId: string,
  titleId: string,
): Promise<void> {
  await db
    .delete(userRatings)
    .where(and(eq(userRatings.userId, userId), eq(userRatings.titleId, titleId)));
}

/**
 * Returns the user's rating for a title, or null if unrated.
 */
export async function getRating(
  db: Db,
  userId: string,
  titleId: string,
): Promise<RatingRow | null> {
  const rows = await db
    .select({
      userId: userRatings.userId,
      titleId: userRatings.titleId,
      stars: userRatings.stars,
      reviewText: userRatings.reviewText,
      updatedAt: userRatings.updatedAt,
    })
    .from(userRatings)
    .where(and(eq(userRatings.userId, userId), eq(userRatings.titleId, titleId)));

  return rows[0] ?? null;
}

// ── Watchlist query ──────────────────────────────────────────────────────────

export interface WatchlistParams {
  userId: string;
  providerIds: string[];
  countryCode: string;
  /** cursor: ISO timestamp string of updatedAt from the last seen row */
  cursor?: string;
  limit: number;
}

export interface WatchlistResult {
  items: TitleListItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * Returns paginated watchlisted titles for a user, ordered by watchlist add time
 * (most recently added first). Each item includes subscription availability for
 * the requested providers/country (may be empty if title became unavailable).
 *
 * Security: userId is from the verified session — never from client input.
 */
export async function getWatchlistedTitles(
  db: Db,
  params: WatchlistParams,
): Promise<WatchlistResult> {
  const { userId, providerIds, countryCode, cursor, limit } = params;

  if (providerIds.length === 0) return { items: [], nextCursor: null, hasMore: false };

  // Decode cursor — it's an ISO timestamp string of the last seen updatedAt
  const cursorDate = cursor ? new Date(cursor) : null;

  const allStateRows = await db
    .select({
      titleId: userTitleStates.titleId,
      updatedAt: userTitleStates.updatedAt,
    })
    .from(userTitleStates)
    .where(
      and(
        eq(userTitleStates.userId, userId),
        eq(userTitleStates.watchlisted, true),
      ),
    )
    .orderBy(desc(userTitleStates.updatedAt))
    // Fetch a reasonable upper bound; cursor filtering applied below
    .limit(1000);

  // Apply cursor filter in JS (avoids complex timestamp SQL inequality across DBs)
  const filtered = cursorDate
    ? allStateRows.filter((r) => r.updatedAt < cursorDate)
    : allStateRows;

  const hasMore = filtered.length > limit;
  const pageRows = hasMore ? filtered.slice(0, limit) : filtered;

  if (pageRows.length === 0) return { items: [], nextCursor: null, hasMore: false };

  const titleIds = pageRows.map((r) => r.titleId);

  // Fetch title metadata
  const titleRows = await db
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
    .where(inArray(titles.id, titleIds));

  // Batch fetch genres
  const genreRows = await db
    .select({
      titleId: titleGenres.titleId,
      genreName: genres.name,
    })
    .from(titleGenres)
    .innerJoin(genres, eq(genres.id, titleGenres.genreId))
    .where(inArray(titleGenres.titleId, titleIds));

  // Batch fetch availability (subscription only, for selected providers/country)
  const availRows = await db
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
    );

  // Fetch provider watermarks for freshness confidence
  const uniqueSlugs = [...new Set(availRows.map((a) => a.providerSlug))];
  const watermarks = await fetchProviderWatermarks(db, uniqueSlugs);
  const cfg = getFreshnessConfig();

  // Build lookup maps
  const genresByTitle = new Map<string, string[]>();
  for (const g of genreRows) {
    const existing = genresByTitle.get(g.titleId) ?? [];
    existing.push(g.genreName);
    genresByTitle.set(g.titleId, existing);
  }

  const availByTitle = new Map<string, Map<string, TitleAvailabilityItem>>();
  for (const a of availRows) {
    const byProvider = availByTitle.get(a.titleId) ?? new Map<string, TitleAvailabilityItem>();
    const existing = byProvider.get(a.providerId);
    if (!existing || (existing.status === "STALE" && a.status === "VERIFIED")) {
      const wm = watermarks.get(a.providerSlug) ?? null;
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
          cfg,
          new Date(),
          wm?.coverageSince ?? null,
        ),
      });
    }
    availByTitle.set(a.titleId, byProvider);
  }

  const titleMetaById = new Map(titleRows.map((t) => [t.id, t]));

  // Preserve watchlist order (most recently added first) while joining metadata
  const items: TitleListItem[] = pageRows
    .filter((r) => titleMetaById.has(r.titleId))
    .map((r) => {
      const meta = titleMetaById.get(r.titleId)!;
      return {
        ...meta,
        popularity: meta.popularity ?? 0,
        genres: genresByTitle.get(r.titleId) ?? [],
        availability: Array.from(availByTitle.get(r.titleId)?.values() ?? []),
      };
    });

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow ? lastRow.updatedAt.toISOString() : null;

  return { items, nextCursor, hasMore };
}
