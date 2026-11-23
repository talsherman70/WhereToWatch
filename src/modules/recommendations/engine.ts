/**
 * Recommendation engine: ANN candidate retrieval, scoring, and diversification
 * (Checkpoint D, FR-030, FR-031).
 *
 * Uses pgvector cosine distance (<=>)  to find titles similar to the user's
 * taste vector. Candidates are scored by combining positive similarity,
 * negative-signal repulsion, and normalized popularity.
 *
 * All candidates are pre-filtered to subscription-eligible titles; the
 * eligibility invariant is enforced inside SQL.
 */

import { sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { MODEL_ID } from "../search/embeddings";

// ── Scoring weights (FR-031 — not finalized) ─────────────────────────────

export const SEMANTIC_W = 0.65;
export const REPULSION_W = 0.30;
export const POPULARITY_W = 0.10;

// ── Types ──────────────────────────────────────────────────────────────────

export interface AnnCandidate {
  titleId: string;
  positiveSim: number;
  negativeSim: number;
  popularity: number;
  score: number;
}

// ── Scoring ────────────────────────────────────────────────────────────────

/**
 * Computes a composite recommendation score.
 *
 * positiveSim: cosine similarity to positive taste vector (0–1).
 * negativeSim: cosine similarity to negative taste vector (0–1); clamped at 0.
 * popularityNorm: tanh-normalized popularity (soft 0–1).
 */
export function computeScore(
  positiveSim: number,
  negativeSim: number,
  popularityNorm: number,
): number {
  return (
    SEMANTIC_W * positiveSim -
    REPULSION_W * Math.max(0, negativeSim) +
    POPULARITY_W * popularityNorm
  );
}

// ── ANN candidate retrieval ─────────────────────────────────────────────────

interface FetchAnnParams {
  posVec: number[];
  negVec: number[] | null;
  providerIds: string[];
  countryCode: string;
  excludedIds: string[];
  limit: number;
}

/**
 * Fetches recommendation candidates using pgvector ANN search.
 *
 * Pre-filters to subscription-eligible titles and excludes watched/hidden.
 * Computes positive and negative cosine similarities in SQL.
 */
export async function fetchAnnCandidates(
  db: Db,
  params: FetchAnnParams,
): Promise<AnnCandidate[]> {
  const { posVec, negVec, providerIds, countryCode, excludedIds, limit } =
    params;

  if (providerIds.length === 0) return [];

  const posLiteral = `[${posVec.join(",")}]`;
  const providerArray = `{${providerIds.join(",")}}`;
  const excludedArray =
    excludedIds.length > 0 ? `{${excludedIds.join(",")}}` : "{}";
  const hasNegative = negVec !== null && negVec.length > 0;
  const negLiteral = hasNegative ? `[${negVec!.join(",")}]` : posLiteral; // unused when hasNegative=false

  const rows = await db.execute<{
    title_id: string;
    positive_sim: number;
    negative_sim: number;
    popularity: number;
  }>(sql`
    WITH eligible AS (
      SELECT DISTINCT title_id
      FROM availability_observations
      WHERE offer_type = 'SUBSCRIPTION'
        AND status IN ('VERIFIED', 'STALE')
        AND country_code = ${countryCode.toUpperCase()}
        AND provider_id = ANY(${providerArray}::uuid[])
    ),
    excluded_titles AS (
      SELECT unnest(${excludedArray}::uuid[]) AS title_id
    )
    SELECT
      te.title_id,
      1 - (te.embedding <=> ${posLiteral}::vector) AS positive_sim,
      ${hasNegative ? sql`1 - (te.embedding <=> ${negLiteral}::vector)` : sql`0::float`} AS negative_sim,
      COALESCE(t.rating, 0) AS popularity
    FROM title_embeddings te
    JOIN titles t ON t.id = te.title_id
    WHERE te.model_id = ${MODEL_ID}
      AND te.embedding IS NOT NULL
      AND te.title_id IN (SELECT title_id FROM eligible)
      AND te.title_id NOT IN (SELECT title_id FROM excluded_titles)
    ORDER BY te.embedding <=> ${posLiteral}::vector
    LIMIT ${limit * 3}
  `);

  const candidates = (
    rows as Array<{
      title_id: string;
      positive_sim: number;
      negative_sim: number;
      popularity: number;
    }>
  ).map((r) => {
    // rating is 0-100; normalize with tanh(rating/50) → ~0 for 0, ~0.46 for 50, ~0.96 for 100
    const popularityNorm = Math.tanh(r.popularity / 50);
    const score = computeScore(
      Number(r.positive_sim),
      Number(r.negative_sim),
      popularityNorm,
    );
    return {
      titleId: r.title_id,
      positiveSim: Number(r.positive_sim),
      negativeSim: Number(r.negative_sim),
      popularity: Number(r.popularity),
      score,
    };
  });

  // Sort by composite score and return top `limit`
  return candidates.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ── Cold-start candidates ───────────────────────────────────────────────────

interface FetchColdStartParams {
  providerIds: string[];
  countryCode: string;
  excludedIds: string[];
  preferredGenreIds: string[];
  limit: number;
}

/**
 * Fetches candidates for cold-start users (no taste vector).
 *
 * Orders by preferred genres first, then by IMDb rating (popularity field not populated by MOTN).
 */
export async function fetchColdStartCandidates(
  db: Db,
  params: FetchColdStartParams,
): Promise<AnnCandidate[]> {
  const { providerIds, countryCode, excludedIds, preferredGenreIds, limit } =
    params;

  if (providerIds.length === 0) return [];

  const providerArray = `{${providerIds.join(",")}}`;
  const excludedArray =
    excludedIds.length > 0 ? `{${excludedIds.join(",")}}` : "{}";
  const genreArray =
    preferredGenreIds.length > 0
      ? `{${preferredGenreIds.join(",")}}`
      : "{}";

  const rows = await db.execute<{
    title_id: string;
    popularity: number;
  }>(
    preferredGenreIds.length > 0
      ? sql`
          SELECT t.id AS title_id, COALESCE(t.rating, 0) AS popularity
          FROM titles t
          WHERE EXISTS (
            SELECT 1
            FROM availability_observations ao
            WHERE ao.title_id = t.id
              AND ao.offer_type = 'SUBSCRIPTION'
              AND ao.status IN ('VERIFIED', 'STALE')
              AND ao.country_code = ${countryCode.toUpperCase()}
              AND ao.provider_id = ANY(${providerArray}::uuid[])
          )
          AND t.id NOT IN (
            SELECT unnest(${excludedArray}::uuid[])
          )
          ORDER BY
            CASE WHEN EXISTS (
              SELECT 1 FROM title_genres tg
              WHERE tg.title_id = t.id
                AND tg.genre_id = ANY(${genreArray}::uuid[])
            ) THEN 1 ELSE 0 END DESC,
            COALESCE(t.rating, 0) DESC, t.id DESC
          LIMIT ${limit}
        `
      : sql`
          SELECT t.id AS title_id, COALESCE(t.rating, 0) AS popularity
          FROM titles t
          WHERE EXISTS (
            SELECT 1
            FROM availability_observations ao
            WHERE ao.title_id = t.id
              AND ao.offer_type = 'SUBSCRIPTION'
              AND ao.status IN ('VERIFIED', 'STALE')
              AND ao.country_code = ${countryCode.toUpperCase()}
              AND ao.provider_id = ANY(${providerArray}::uuid[])
          )
          AND t.id NOT IN (
            SELECT unnest(${excludedArray}::uuid[])
          )
          ORDER BY COALESCE(t.rating, 0) DESC, t.id DESC
          LIMIT ${limit}
        `,
  );

  return (rows as Array<{ title_id: string; popularity: number }>).map((r) => ({
    titleId: r.title_id,
    positiveSim: 0,
    negativeSim: 0,
    popularity: Number(r.popularity),
    score: Number(r.popularity) / 100,
  }));
}

// ── Anchor-based candidates ("Because You Liked") ──────────────────────────

interface FetchAnchorParams {
  anchorTitleId: string;
  providerIds: string[];
  countryCode: string;
  excludedIds: string[];
  limit: number;
}

/**
 * Fetches titles similar to a specific anchor title (ANN on its embedding).
 *
 * Used for "Because You Liked [Title]" sections.
 */
export async function fetchAnchorCandidates(
  db: Db,
  params: FetchAnchorParams,
): Promise<AnnCandidate[]> {
  const { anchorTitleId, providerIds, countryCode, excludedIds, limit } =
    params;

  if (providerIds.length === 0) return [];

  // Fetch anchor embedding first
  const anchorRows = await db.execute<{ embedding: string }>(sql`
    SELECT embedding::text
    FROM title_embeddings
    WHERE title_id = ${anchorTitleId}::uuid
      AND model_id = ${MODEL_ID}
      AND embedding IS NOT NULL
    LIMIT 1
  `);

  const anchorRowsTyped = anchorRows as Array<{ embedding: string }>;
  if (anchorRowsTyped.length === 0 || !anchorRowsTyped[0]) return [];

  const anchorEmbedding = anchorRowsTyped[0].embedding
    .slice(1, -1)
    .split(",")
    .map(Number);

  // Exclude the anchor itself in addition to any other excluded IDs
  const allExcluded = Array.from(new Set([anchorTitleId, ...excludedIds]));

  return fetchAnnCandidates(db, {
    posVec: anchorEmbedding,
    negVec: null,
    providerIds,
    countryCode,
    excludedIds: allExcluded,
    limit,
  });
}

// ── Diversification ─────────────────────────────────────────────────────────

/**
 * Diversifies a ranked list of candidates by limiting per-genre representation.
 *
 * Preserves overall score ordering within the per-genre cap constraint.
 * Titles with multiple genres count against each genre's cap independently.
 */
export function diversify(
  candidates: AnnCandidate[],
  genreMap: Map<string, string[]>,
  maxPerGenre = 3,
): AnnCandidate[] {
  const genreCounts = new Map<string, number>();
  const result: AnnCandidate[] = [];

  for (const candidate of candidates) {
    const genres = genreMap.get(candidate.titleId) ?? [];

    // Check if adding this candidate would exceed the cap for any genre
    if (genres.length > 0) {
      const wouldExceed = genres.some(
        (g) => (genreCounts.get(g) ?? 0) >= maxPerGenre,
      );
      if (wouldExceed) continue;
    }

    // Accept this candidate
    result.push(candidate);
    for (const g of genres) {
      genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
    }
  }

  return result;
}
