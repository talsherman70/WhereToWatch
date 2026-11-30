/**
 * Homepage recommendation sections builder (Checkpoint D, FR-030–FR-033).
 *
 * Assembles up to four sections for authenticated users:
 *   1. "Recommended for You" — taste-vector ANN (warm) or genre+popularity (cold)
 *   2. "Trending on Your Services" — top-popularity eligible titles
 *   3. "Because You Liked [Title]" — ANN from anchor title embedding
 *   4. "Explore by Genre" — preferred-genre or most-common-genre titles
 *
 * A global shownTitleIds Set prevents duplicates across sections.
 * All candidates must pass the subscription eligibility filter enforced in SQL.
 */

import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import {
  genres,
  titleGenres,
  userPreferences,
  userTitleStates,
} from "../../lib/db/schema";
import { fetchTitleData } from "../search/hybrid";
import type { TitleListItem } from "../catalog/browse";
import {
  computeTasteVectors,
  type TasteVectors,
} from "./taste-vector";
import {
  diversify,
  fetchAnchorCandidates,
  fetchAnnCandidates,
  fetchColdStartCandidates,
  type AnnCandidate,
} from "./engine";

// ── Types ──────────────────────────────────────────────────────────────────

export interface RecommendationSection {
  id:
    | "recommended_for_you"
    | "trending"
    | "because_you_liked"
    | "explore_by_genre";
  title: string;
  explanation: string;
  items: TitleListItem[];
  isPersonalized: boolean;
  /** For "because_you_liked" — the anchor title name (included in section title). */
  anchorTitle?: string;
}

export interface HomepageParams {
  userId: string | null;
  providerIds: string[];
  countryCode: string;
  limit: number;
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Returns genre preferences for a user (genreId + name). */
async function getUserGenrePreferences(
  db: Db,
  userId: string,
): Promise<Array<{ genreId: string; genreName: string }>> {
  return db
    .select({ genreId: userPreferences.genreId, genreName: genres.name })
    .from(userPreferences)
    .innerJoin(genres, eq(genres.id, userPreferences.genreId))
    .where(eq(userPreferences.userId, userId));
}

/** Returns title IDs that the user has watched or hidden. */
async function getExcludedTitleIds(
  db: Db,
  userId: string,
): Promise<string[]> {
  const rows = await db
    .select({ titleId: userTitleStates.titleId })
    .from(userTitleStates)
    .where(
      and(
        eq(userTitleStates.userId, userId),
        or(
          eq(userTitleStates.watched, true),
          eq(userTitleStates.hidden, true),
        ),
      ),
    );
  return rows.map((r) => r.titleId);
}

/**
 * Fetches top-rated eligible titles, excluding already-shown ones.
 * Orders by IMDb rating (best available proxy; popularity field is not populated by MOTN).
 */
async function fetchTrendingCandidates(
  db: Db,
  params: {
    providerIds: string[];
    countryCode: string;
    excludedIds: string[];
    limit: number;
  },
): Promise<AnnCandidate[]> {
  const { providerIds, countryCode, excludedIds, limit } = params;

  if (providerIds.length === 0) return [];

  const providerArray = `{${providerIds.join(",")}}`;
  const excludedArray =
    excludedIds.length > 0 ? `{${excludedIds.join(",")}}` : "{}";

  const rows = await db.execute<{ title_id: string; popularity: number }>(sql`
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
  `);

  return (rows as Array<{ title_id: string; popularity: number }>).map((r) => ({
    titleId: r.title_id,
    positiveSim: 0,
    negativeSim: 0,
    popularity: Number(r.popularity),
    score: Number(r.popularity) / 100,
  }));
}

/**
 * Builds a genreMap (titleId → genre names[]) for a set of title IDs.
 */
async function buildGenreMap(
  db: Db,
  titleIds: string[],
): Promise<Map<string, string[]>> {
  if (titleIds.length === 0) return new Map();

  const rows = await db
    .select({ titleId: titleGenres.titleId, genreName: genres.name })
    .from(titleGenres)
    .innerJoin(genres, eq(genres.id, titleGenres.genreId))
    .where(inArray(titleGenres.titleId, titleIds));

  const map = new Map<string, string[]>();
  for (const r of rows) {
    const arr = map.get(r.titleId) ?? [];
    arr.push(r.genreName);
    map.set(r.titleId, arr);
  }
  return map;
}

/**
 * Finds the two most common genre names from a set of titles.
 */
async function getMostCommonGenres(
  db: Db,
  titleIds: string[],
  topN = 2,
): Promise<string[]> {
  if (titleIds.length === 0) return [];

  const rows = await db.execute<{ genre_name: string; cnt: number }>(sql`
    SELECT g.name AS genre_name, COUNT(*) AS cnt
    FROM title_genres tg
    JOIN genres g ON g.id = tg.genre_id
    WHERE tg.title_id = ANY(${`{${titleIds.join(",")}}`}::uuid[])
    GROUP BY g.name
    ORDER BY cnt DESC
    LIMIT ${topN}
  `);

  return (rows as Array<{ genre_name: string }>).map((r) => r.genre_name);
}

/**
 * Fetches eligible titles matching specific genre names, excluding already shown.
 */
async function fetchGenreSectionCandidates(
  db: Db,
  params: {
    genreNames: string[];
    providerIds: string[];
    countryCode: string;
    excludedIds: string[];
    limit: number;
  },
): Promise<AnnCandidate[]> {
  const { genreNames, providerIds, countryCode, excludedIds, limit } = params;

  if (genreNames.length === 0 || providerIds.length === 0) return [];

  const providerArray = `{${providerIds.join(",")}}`;
  const excludedArray =
    excludedIds.length > 0 ? `{${excludedIds.join(",")}}` : "{}";

  const rows = await db.execute<{ title_id: string; popularity: number }>(sql`
    SELECT t.id AS title_id, COALESCE(t.rating, 0) AS popularity
    FROM titles t
    WHERE EXISTS (
      SELECT 1 FROM title_genres tg
      JOIN genres g ON g.id = tg.genre_id
      WHERE tg.title_id = t.id
        AND g.name = ANY(${`{${genreNames.map((n) => `"${n}"`).join(",")}}`}::text[])
    )
    AND EXISTS (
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
  `);

  return (rows as Array<{ title_id: string; popularity: number }>).map((r) => ({
    titleId: r.title_id,
    positiveSim: 0,
    negativeSim: 0,
    popularity: Number(r.popularity),
    score: Number(r.popularity) / 100,
  }));
}

// ── buildHomepageSections ──────────────────────────────────────────────────

/**
 * Builds all homepage recommendation sections for a user (or guest).
 *
 * Returns an empty array if no providers are configured.
 */
export async function buildHomepageSections(
  db: Db,
  params: HomepageParams,
): Promise<RecommendationSection[]> {
  const { userId, providerIds, countryCode, limit } = params;

  if (providerIds.length === 0) return [];

  const sections: RecommendationSection[] = [];
  const shownTitleIds = new Set<string>();

  // ── User state ───────────────────────────────────────────────────────────
  let excludedIds: string[] = [];
  let tasteVectors: TasteVectors | null = null;
  let genrePrefs: Array<{ genreId: string; genreName: string }> = [];

  if (userId) {
    [excludedIds, tasteVectors, genrePrefs] = await Promise.all([
      getExcludedTitleIds(db, userId),
      computeTasteVectors(db, userId),
      getUserGenrePreferences(db, userId),
    ]);
  }

  const allExcluded = (): string[] => [
    ...excludedIds,
    ...Array.from(shownTitleIds),
  ];

  // ── Sections 1 + 2: fetch candidates in parallel ─────────────────────────
  // Both sections use only `excludedIds` (from DB, already computed above) so
  // their candidate queries are independent and can run concurrently.
  const preferredGenreIds = genrePrefs.map((g) => g.genreId);

  const [s1Candidates, s2Candidates] = await Promise.all([
    // Section 1 candidate path
    (async (): Promise<{ candidates: AnnCandidate[]; explanation: string; isPersonalized: boolean }> => {
      if (tasteVectors?.positive && tasteVectors.isWarm) {
        const rawCandidates = await fetchAnnCandidates(db, {
          posVec: tasteVectors.positive,
          negVec: tasteVectors.negative,
          providerIds,
          countryCode,
          excludedIds,
          limit: limit * 2,
        });
        const genreMap = await buildGenreMap(db, rawCandidates.map((c) => c.titleId));
        return {
          candidates: diversify(rawCandidates, genreMap, 3).slice(0, limit),
          explanation: "Based on your ratings and watchlist",
          isPersonalized: true,
        };
      } else {
        const candidates = await fetchColdStartCandidates(db, {
          providerIds,
          countryCode,
          excludedIds,
          preferredGenreIds,
          limit,
        });
        return {
          candidates,
          explanation: preferredGenreIds.length > 0 ? "Based on your selected genres" : "Top rated on your services",
          isPersonalized: false,
        };
      }
    })(),
    // Section 2 candidate path
    fetchTrendingCandidates(db, { providerIds, countryCode, excludedIds, limit }),
  ]);

  // Deduplicate S2 against S1 (preserving UX: same title won't appear in both sections)
  const s1TitleIdSet = new Set(s1Candidates.candidates.map((c) => c.titleId));
  const s2CandidatesDeduped = s2Candidates.filter((c) => !s1TitleIdSet.has(c.titleId));

  // Fetch title data for sections 1 and 2 in parallel
  const s1TitleIds = s1Candidates.candidates.map((c) => c.titleId);
  const s2TitleIds = s2CandidatesDeduped.map((c) => c.titleId);

  const [s1Items, s2Items] = await Promise.all([
    fetchTitleData(db, s1TitleIds, providerIds, countryCode),
    fetchTitleData(db, s2TitleIds, providerIds, countryCode),
  ]);

  for (const id of s1TitleIds) shownTitleIds.add(id);
  for (const id of s2TitleIds) shownTitleIds.add(id);

  sections.push({
    id: "recommended_for_you",
    title: "Recommended for You",
    explanation: s1Candidates.explanation,
    items: s1Items,
    isPersonalized: s1Candidates.isPersonalized,
  });

  sections.push({
    id: "trending",
    title: "Top Rated on Your Services",
    explanation: "Highest-rated titles available on your streaming services",
    items: s2Items,
    isPersonalized: false,
  });

  // ── Section 3: Because You Liked [Title] ────────────────────────────────
  if (tasteVectors?.anchorTitleId && tasteVectors.anchorTitleName) {
    const { anchorTitleId, anchorTitleName, anchorWeight, anchorSource } =
      tasteVectors;

    const candidates = await fetchAnchorCandidates(db, {
      anchorTitleId,
      providerIds,
      countryCode,
      excludedIds: allExcluded(),
      limit,
    });

    if (candidates.length > 0) {
      const titleIds = candidates.map((c) => c.titleId);
      const items = await fetchTitleData(
        db,
        titleIds,
        providerIds,
        countryCode,
      );

      for (const id of titleIds) shownTitleIds.add(id);

      const verb = anchorSource === "rating" ? "Rated" : "Saved";
      const sentimentWord = anchorWeight >= 0.9 ? "loved" : "liked";

      sections.push({
        id: "because_you_liked",
        title: `Because You ${verb} ${anchorTitleName}`,
        explanation: `Because you ${sentimentWord} "${anchorTitleName}"`,
        items,
        isPersonalized: true,
        anchorTitle: anchorTitleName,
      });
    }
  }

  // ── Section 4: Explore by Genre ──────────────────────────────────────────
  {
    let genreNames: string[] = genrePrefs.map((g) => g.genreName);

    if (genreNames.length === 0) {
      // Fall back to most common genres from already-shown titles
      const shownIds = Array.from(shownTitleIds);
      genreNames = await getMostCommonGenres(db, shownIds, 2);
    }

    if (genreNames.length > 0) {
      const candidates = await fetchGenreSectionCandidates(db, {
        genreNames,
        providerIds,
        countryCode,
        excludedIds: allExcluded(),
        limit,
      });

      if (candidates.length > 0) {
        const titleIds = candidates.map((c) => c.titleId);
        const items = await fetchTitleData(
          db,
          titleIds,
          providerIds,
          countryCode,
        );

        for (const id of titleIds) shownTitleIds.add(id);

        sections.push({
          id: "explore_by_genre",
          title: "Explore by Genre",
          explanation: genreNames.join(", "),
          items,
          isPersonalized: genrePrefs.length > 0,
        });
      }
    }
  }

  return sections;
}
