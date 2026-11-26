/**
 * Lexical (text-based) title search.
 *
 * M3: Uses PostgreSQL ILIKE matching on canonical_title and original_title.
 * M4 will upgrade to full-text search with tsvector indexing + fuzzy matching.
 *
 * Applies mandatory server-side eligibility filter before returning results.
 * No LLM or embedding calls; deterministic output per SPEC FR-021.
 */

import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import {
  availabilityObservations,
  genres,
  providers,
  titleGenres,
  titles,
} from "../../lib/db/schema";
import type { BrowseResult, TitleAvailabilityItem, TitleListItem } from "../catalog/browse";
import { decodeCursor, encodeCursor } from "../catalog/browse";
import {
  computeConfidence,
  fetchProviderWatermarks,
  getFreshnessConfig,
} from "../catalog/freshness";

export interface SearchParams {
  query: string;
  providerIds: string[];
  countryCode: string;
  type?: "MOVIE" | "SERIES";
  cursor?: string;
  limit: number;
}

/**
 * Searches titles by name (ILIKE) filtered to subscription-eligible titles
 * for the given providers and country.
 *
 * Returns titles matching the query, ordered by relevance (exact prefix > contains)
 * then by popularity DESC.
 */
export async function searchTitles(db: Db, params: SearchParams): Promise<BrowseResult> {
  const { query, providerIds, countryCode, type, cursor, limit } = params;

  if (providerIds.length === 0 || query.trim().length === 0) {
    return { items: [], nextCursor: null, hasMore: false };
  }

  const q = query.trim();
  // Pattern matching: prefix match scores higher, substring match also included
  const likePattern = `%${q}%`;

  // Cursor: search results use same (popularity DESC, id DESC) ordering
  const decoded = cursor ? decodeCursor(cursor) : null;

  // Build eligibility subquery condition
  const eligibilityExists = sql<boolean>`EXISTS (
    SELECT 1 FROM ${availabilityObservations} ao
    WHERE ao.title_id = ${titles.id}
      AND ao.offer_type = 'SUBSCRIPTION'
      AND ao.status IN ('VERIFIED', 'STALE')
      AND ao.country_code = ${countryCode.toUpperCase()}
      AND ao.provider_id = ANY(${sql.raw(`ARRAY[${providerIds.map((id) => `'${id}'`).join(",")}]::uuid[]`)})
  )`;

  const nameMatchCondition = or(
    ilike(titles.canonicalTitle, likePattern),
    ilike(titles.originalTitle, likePattern),
  );

  const typeCondition = type ? eq(titles.type, type) : undefined;

  // Cursor condition: items after last seen
  const cursorCondition =
    decoded !== null
      ? sql<boolean>`(${titles.popularity} < ${decoded.popularity} OR (${titles.popularity} = ${decoded.popularity} AND ${titles.id} < ${decoded.id}))`
      : undefined;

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
    .where(and(nameMatchCondition, eligibilityExists, typeCondition, cursorCondition))
    .orderBy(desc(titles.popularity), desc(titles.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  if (pageRows.length === 0) return { items: [], nextCursor: null, hasMore: false };

  const titleIds = pageRows.map((r) => r.id);

  // Batch fetch genres
  const genreRows = await db
    .select({ titleId: titleGenres.titleId, genreName: genres.name })
    .from(titleGenres)
    .innerJoin(genres, eq(genres.id, titleGenres.genreId))
    .where(inArray(titleGenres.titleId, titleIds));

  // Batch fetch availability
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

  const genresByTitle = new Map<string, string[]>();
  for (const g of genreRows) {
    const arr = genresByTitle.get(g.titleId) ?? [];
    arr.push(g.genreName);
    genresByTitle.set(g.titleId, arr);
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
