/**
 * Hybrid search: lexical + semantic (pgvector) with RRF fusion (M4).
 *
 * Key design decisions:
 * - Semantic search pre-filters to eligible title IDs (CTE-based), so the
 *   LIMIT applies only within the eligible set — no eligible results missed.
 * - RRF (Reciprocal Rank Fusion, k=60) merges both ranked lists without
 *   requiring training data or parameter tuning.
 * - Exact title match (case-insensitive equality on canonical or original title)
 *   is boosted to rank 1 regardless of RRF score.
 * - LLM intent extraction is optional (structural constraints only) and
 *   cached; failure degrades gracefully to lexical-only (FR-025).
 *
 * SPEC §6.2: eligibility filter is mandatory and runs inside the SQL query,
 * not as a post-retrieval step. LLM/embedding output has no authority over
 * availability claims.
 *
 * ESTIMATE: p95 latency ~250ms (cached intent), ~850ms (uncached) — not benchmarked.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import {
  availabilityObservations,
  genres,
  providers,
  titleGenres,
  titles,
} from "../../lib/db/schema";
import {
  decodeCursor,
  encodeCursor,
  type BrowseResult,
  type TitleAvailabilityItem,
  type TitleListItem,
} from "../catalog/browse";
import {
  computeConfidence,
  fetchProviderWatermarks,
  getFreshnessConfig,
} from "../catalog/freshness";
import {
  generateQueryEmbedding,
  MODEL_ID,
} from "./embeddings";
import {
  extractSearchIntent,
  hasStructuredConstraints,
  type SearchIntent,
} from "./intent";
import { searchTitles as lexicalSearch, type SearchParams } from "./lexical";
import { detectQueryRoute } from "./router";

// ── Types ───────────────────────────────────────────────────────────────────

export interface HybridSearchParams {
  query: string;
  providerIds: string[];
  countryCode: string;
  type?: "MOVIE" | "SERIES";
  cursor?: string;
  limit: number;
  /**
   * When true, skips semantic retrieval and returns lexical results only.
   * Used by callers that have already determined semantic retrieval should be
   * bypassed — e.g. the SSR search path when the per-IP rate limit is exceeded.
   * The result always has searchMode "LEXICAL" and degraded false (rate limiting
   * is not an embedding service failure).
   */
  forceLexical?: boolean;
}

export interface HybridSearchResult extends BrowseResult {
  searchMode: "LEXICAL" | "SEMANTIC";
  degraded: boolean;
}

// ── RRF fusion ──────────────────────────────────────────────────────────────

/**
 * Reciprocal Rank Fusion with k=60 (standard default).
 *
 * Score formula: Σ 1 / (k + rank + 1)  for each list a title appears in.
 * Titles in both lists score higher than titles in only one list.
 * Exact match override is applied after fusion (see applyExactBoost).
 */
export function reciprocalRankFusion(
  lexicalIds: string[],
  semanticIds: string[],
  k = 60,
): Map<string, number> {
  const scores = new Map<string, number>();

  for (const [rank, id] of lexicalIds.entries()) {
    scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
  }
  for (const [rank, id] of semanticIds.entries()) {
    scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
  }

  return scores;
}

/**
 * Boosts exact title matches (case-insensitive equality) to rank 1.
 *
 * "Exact" means canonical_title === query or original_title === query.
 * Score is set to Infinity so it always sorts first regardless of RRF score.
 */
export function applyExactBoost(
  scores: Map<string, number>,
  candidates: Array<{ id: string; canonicalTitle: string; originalTitle: string | null }>,
  query: string,
): Map<string, number> {
  const q = query.toLowerCase().trim();
  const result = new Map(scores);

  for (const c of candidates) {
    if (
      c.canonicalTitle.toLowerCase() === q ||
      (c.originalTitle !== null && c.originalTitle.toLowerCase() === q)
    ) {
      result.set(c.id, Infinity);
    }
  }

  return result;
}

// ── Semantic candidate retrieval ─────────────────────────────────────────────

interface SemanticCandidate {
  titleId: string;
  similarity: number;
}

/**
 * Retrieves semantic candidates using pgvector ANN search.
 *
 * Pre-filters to eligible title IDs via CTE so the LIMIT applies only
 * within the eligible set — no eligible titles are missed due to the LIMIT.
 *
 * ESTIMATE: latency ~10-50ms for HNSW search on 7K vectors — not benchmarked.
 */
async function fetchSemanticCandidates(
  db: Db,
  params: {
    queryEmbedding: number[];
    providerIds: string[];
    countryCode: string;
    limit: number;
  },
): Promise<SemanticCandidate[]> {
  const { queryEmbedding, providerIds, countryCode, limit } = params;

  if (providerIds.length === 0) return [];

  const embeddingLiteral = `[${queryEmbedding.join(",")}]`;
  const providerArray = `{${providerIds.join(",")}}`;

  // CTE pre-filters to eligible title IDs, then ANN search runs only on that subset.
  // This ensures LIMIT is applied to eligible titles, not to the full embedding space.
  const rows = await db.execute<{ title_id: string; similarity: number }>(sql`
    WITH eligible AS (
      SELECT DISTINCT title_id
      FROM availability_observations
      WHERE offer_type = 'SUBSCRIPTION'
        AND status IN ('VERIFIED', 'STALE')
        AND country_code = ${countryCode.toUpperCase()}
        AND provider_id = ANY(${providerArray}::uuid[])
    )
    SELECT
      te.title_id,
      1 - (te.embedding <=> ${embeddingLiteral}::vector) AS similarity
    FROM title_embeddings te
    WHERE te.model_id = ${MODEL_ID}
      AND te.embedding IS NOT NULL
      AND te.title_id IN (SELECT title_id FROM eligible)
    ORDER BY te.embedding <=> ${embeddingLiteral}::vector
    LIMIT ${limit}
  `);

  return (rows as Array<{ title_id: string; similarity: number }>).map((r) => ({
    titleId: r.title_id,
    similarity: r.similarity,
  }));
}

// ── Full title data fetch ───────────────────────────────────────────────────

/**
 * Fetches complete TitleListItem data for a set of title IDs.
 * Reuses the same batch pattern as lexical.ts for consistency.
 */
export async function fetchTitleData(
  db: Db,
  titleIds: string[],
  providerIds: string[],
  countryCode: string,
): Promise<TitleListItem[]> {
  if (titleIds.length === 0) return [];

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

  if (titleRows.length === 0) return [];

  const [genreRows, availRows] = await Promise.all([
    db
      .select({ titleId: titleGenres.titleId, genreName: genres.name })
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

  const genresByTitle = new Map<string, string[]>();
  for (const g of genreRows) {
    const arr = genresByTitle.get(g.titleId) ?? [];
    arr.push(g.genreName);
    genresByTitle.set(g.titleId, arr);
  }

  const availByTitle = new Map<string, Map<string, TitleAvailabilityItem>>();
  for (const a of availRows) {
    const byProvider =
      availByTitle.get(a.titleId) ?? new Map<string, TitleAvailabilityItem>();
    const existing = byProvider.get(a.providerId);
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

  // Preserve the order of titleIds (caller's sort order)
  const titleMap = new Map(titleRows.map((r) => [r.id, r]));
  return titleIds
    .map((id) => {
      const row = titleMap.get(id);
      if (!row) return null;
      return {
        ...row,
        popularity: row.popularity ?? 0,
        genres: genresByTitle.get(id) ?? [],
        availability: Array.from(availByTitle.get(id)?.values() ?? []),
      };
    })
    .filter((item): item is TitleListItem => item !== null);
}

// ── Main hybrid search ──────────────────────────────────────────────────────

/**
 * Unified search combining lexical and semantic retrieval with RRF fusion.
 *
 * Falls back to lexical-only if the embedding API fails (FR-025).
 * Eligibility filtering is enforced inside SQL — the LLM and pgvector pipeline
 * cannot bypass it (SPEC §6.3 trust boundary).
 */
export async function hybridSearch(
  db: Db,
  params: HybridSearchParams,
): Promise<HybridSearchResult> {
  const { query, providerIds, countryCode, type, cursor, limit, forceLexical } = params;

  if (providerIds.length === 0 || !query.trim()) {
    return { items: [], nextCursor: null, hasMore: false, searchMode: "LEXICAL", degraded: false };
  }

  const route = detectQueryRoute(query);

  // ── Lexical search (always runs) ──────────────────────────────────────────
  const lexicalParams: SearchParams = {
    query,
    providerIds,
    countryCode,
    type,
    limit: 100, // over-fetch for RRF candidate pool
    // Note: cursor not passed to lexical here; we paginate on the merged result
  };
  const lexicalResultPromise = lexicalSearch(db, lexicalParams);

  // ── Semantic + intent (only in HYBRID mode) ───────────────────────────────
  let degraded = false;
  let searchMode: "LEXICAL" | "SEMANTIC" = "LEXICAL";
  let semanticCandidates: SemanticCandidate[] = [];
  let intent: SearchIntent | null = null;

  if (route === "HYBRID" && !forceLexical) {
    searchMode = "SEMANTIC";

    const [embeddingResult, intentResult] = await Promise.allSettled([
      generateQueryEmbedding(query),
      hasStructuredConstraints(query) ? extractSearchIntent(db, query) : Promise.resolve(null),
    ]);

    if (embeddingResult.status === "rejected") {
      // Embedding failed → fall back to lexical only (FR-025)
      console.warn("[hybridSearch] Embedding failed, falling back to lexical:", embeddingResult.reason);
      degraded = true;
      searchMode = "LEXICAL";
    } else {
      const queryEmbedding = embeddingResult.value;
      semanticCandidates = await fetchSemanticCandidates(db, {
        queryEmbedding,
        providerIds,
        countryCode,
        limit: 100,
      }).catch((err) => {
        console.warn("[hybridSearch] Semantic search failed:", err);
        degraded = true;
        return [];
      });
    }

    if (intentResult.status === "fulfilled") {
      intent = intentResult.value;
    }
  }

  const lexicalResult = await lexicalResultPromise;

  // ── If LEXICAL only (no semantic candidates) ──────────────────────────────
  if (semanticCandidates.length === 0) {
    let items = lexicalResult.items;
    if (intent) items = applyIntentFilters(items, intent, type);

    // Apply exact title boost: move exact title match to rank 1
    const q = query.toLowerCase().trim();
    items = [...items].sort((a, b) => {
      const aExact = a.canonicalTitle.toLowerCase() === q || a.originalTitle?.toLowerCase() === q;
      const bExact = b.canonicalTitle.toLowerCase() === q || b.originalTitle?.toLowerCase() === q;
      if (aExact === bExact) return 0;
      return aExact ? -1 : 1;
    });

    return paginateItems(items, cursor, limit, searchMode, degraded);
  }

  // ── RRF fusion ────────────────────────────────────────────────────────────
  const lexicalIds = lexicalResult.items.map((i) => i.id);
  const semanticIds = semanticCandidates.map((c) => c.titleId);

  let scores = reciprocalRankFusion(lexicalIds, semanticIds);

  // Exact title boost: exact match always ranks first
  scores = applyExactBoost(scores, lexicalResult.items, query);

  // Collect all unique candidate IDs, sorted by score descending
  const allIds = Array.from(scores.keys()).sort(
    (a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0),
  );

  // ── Fetch full data for all merged candidates ─────────────────────────────
  // Lexical items already have full data; semantic-only titles need a DB fetch
  const lexicalDataById = new Map(lexicalResult.items.map((i) => [i.id, i]));
  const semanticOnlyIds = allIds.filter((id) => !lexicalDataById.has(id));

  const semanticOnlyData = await fetchTitleData(
    db,
    semanticOnlyIds,
    providerIds,
    countryCode,
  );
  const semanticDataById = new Map(semanticOnlyData.map((i) => [i.id, i]));

  // Build the merged, ordered list
  let mergedItems: TitleListItem[] = allIds
    .map((id) => lexicalDataById.get(id) ?? semanticDataById.get(id))
    .filter((item): item is TitleListItem => item !== undefined);

  // Apply structured intent filters (year, type override)
  if (intent) {
    mergedItems = applyIntentFilters(mergedItems, intent, type);
  }

  return paginateItems(mergedItems, cursor, limit, searchMode, degraded);
}

// ── Intent filters ──────────────────────────────────────────────────────────

function applyIntentFilters(
  items: TitleListItem[],
  intent: SearchIntent,
  typeOverride?: "MOVIE" | "SERIES",
): TitleListItem[] {
  return items.filter((item) => {
    // Type filter: explicit param wins over intent
    const effectiveType = typeOverride ?? intent.type;
    if (effectiveType && item.type !== effectiveType) return false;

    // Year range filter
    const year = item.type === "MOVIE" ? item.releaseYear : item.firstAirYear;
    if (year !== null && year !== undefined) {
      if (intent.yearMin !== null && intent.yearMin !== undefined && year < intent.yearMin) return false;
      if (intent.yearMax !== null && intent.yearMax !== undefined && year > intent.yearMax) return false;
    }

    return true;
  });
}

// ── Pagination ──────────────────────────────────────────────────────────────

function paginateItems(
  items: TitleListItem[],
  cursor: string | undefined,
  limit: number,
  searchMode: "LEXICAL" | "SEMANTIC",
  degraded: boolean,
): HybridSearchResult {
  // Cursor: skip items we've already seen
  // For hybrid mode, cursor is an index-based offset encoded as base64url
  let startIndex = 0;
  if (cursor) {
    const decoded = decodeCursor(cursor) as { popularity: number; id: string } | null;
    if (decoded) {
      const idx = items.findIndex((i) => i.id === decoded.id);
      if (idx !== -1) startIndex = idx + 1;
    }
  }

  const page = items.slice(startIndex, startIndex + limit + 1);
  const hasMore = page.length > limit;
  const pageItems = hasMore ? page.slice(0, limit) : page;

  const lastItem = pageItems[pageItems.length - 1];
  const nextCursor =
    hasMore && lastItem
      ? encodeCursor({ popularity: lastItem.popularity ?? 0, id: lastItem.id })
      : null;

  return { items: pageItems, nextCursor, hasMore, searchMode, degraded };
}
