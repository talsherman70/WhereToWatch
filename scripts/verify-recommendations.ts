/**
 * Live recommendation engine verification script.
 * Tests 5 user profiles against live DB data using the actual engine functions.
 *
 * Usage: npx tsx --env-file .env.local scripts/verify-recommendations.ts
 */

import { sql } from "drizzle-orm";
import { getDb } from "../src/lib/db/index.js";
import {
  fetchAnnCandidates,
  fetchColdStartCandidates,
  type AnnCandidate,
} from "../src/modules/recommendations/engine.js";
import { l2Normalize } from "../src/modules/recommendations/taste-vector.js";
import { MODEL_ID } from "../src/modules/search/embeddings.js";

type Db = ReturnType<typeof getDb>;

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Fetch all IL provider IDs from DB */
async function getProviderIds(db: Db): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    SELECT id FROM providers WHERE active = true
  `);
  return (rows as Array<{ id: string }>).map((r) => r.id);
}

/** Look up title IDs by genre slug(s) with embeddings, ordered by popularity */
async function getTitleIdsByGenre(
  db: Db,
  genreSlugs: string[],
  limit = 5,
): Promise<Array<{ id: string; canonical_title: string }>> {
  const slugArray = `{${genreSlugs.map((s) => `"${s}"`).join(",")}}`;
  // Include popularity in SELECT so ORDER BY works with DISTINCT
  const rows = await db.execute<{
    id: string;
    canonical_title: string;
    popularity: number;
  }>(sql`
    SELECT DISTINCT t.id, t.canonical_title, t.popularity
    FROM titles t
    JOIN title_genres tg ON tg.title_id = t.id
    JOIN genres g ON g.id = tg.genre_id
    JOIN title_embeddings te ON te.title_id = t.id
    WHERE g.slug = ANY(${slugArray}::text[])
      AND te.embedding IS NOT NULL
      AND te.model_id = ${MODEL_ID}
    ORDER BY t.popularity DESC
    LIMIT ${limit}
  `);
  return (
    rows as Array<{ id: string; canonical_title: string; popularity: number }>
  ).map(({ id, canonical_title }) => ({ id, canonical_title }));
}

/** Fetch embeddings for given title IDs */
async function fetchEmbeddings(
  db: Db,
  titleIds: string[],
): Promise<Map<string, number[]>> {
  if (titleIds.length === 0) return new Map();
  const idArray = `{${titleIds.join(",")}}`;
  const rows = await db.execute<{ title_id: string; embedding: string }>(sql`
    SELECT title_id, embedding::text AS embedding
    FROM title_embeddings
    WHERE title_id = ANY(${idArray}::uuid[])
      AND model_id = ${MODEL_ID}
      AND embedding IS NOT NULL
  `);
  const map = new Map<string, number[]>();
  for (const row of rows as Array<{ title_id: string; embedding: string }>) {
    const vec = row.embedding
      .slice(1, -1)
      .split(",")
      .map(Number);
    map.set(row.title_id, vec);
  }
  return map;
}

/** Compute weighted average then L2-normalize */
function buildTasteVector(embeddings: number[][]): number[] | null {
  if (embeddings.length === 0) return null;
  const dim = embeddings[0]!.length;
  const acc = new Array<number>(dim).fill(0);
  for (const emb of embeddings) {
    for (let i = 0; i < dim; i++) {
      acc[i] = (acc[i] ?? 0) + (emb[i] ?? 0);
    }
  }
  const avg = acc.map((v) => v / embeddings.length);
  return l2Normalize(avg);
}

/** Fetch genres for a list of title IDs */
async function fetchGenresForTitles(
  db: Db,
  titleIds: string[],
): Promise<Map<string, string[]>> {
  if (titleIds.length === 0) return new Map();
  const idArray = `{${titleIds.join(",")}}`;
  const rows = await db.execute<{ title_id: string; genre_name: string }>(sql`
    SELECT tg.title_id, g.name AS genre_name
    FROM title_genres tg
    JOIN genres g ON g.id = tg.genre_id
    WHERE tg.title_id = ANY(${idArray}::uuid[])
  `);
  const map = new Map<string, string[]>();
  for (const row of rows as Array<{ title_id: string; genre_name: string }>) {
    if (!map.has(row.title_id)) map.set(row.title_id, []);
    map.get(row.title_id)!.push(row.genre_name);
  }
  return map;
}

/** Fetch canonical_title for a list of title IDs */
async function fetchTitles(
  db: Db,
  titleIds: string[],
): Promise<Map<string, { canonicalTitle: string; type: string }>> {
  if (titleIds.length === 0) return new Map();
  const idArray = `{${titleIds.join(",")}}`;
  const rows = await db.execute<{
    id: string;
    canonical_title: string;
    type: string;
  }>(sql`
    SELECT id, canonical_title, type FROM titles
    WHERE id = ANY(${idArray}::uuid[])
  `);
  const map = new Map<string, { canonicalTitle: string; type: string }>();
  for (const row of rows as Array<{
    id: string;
    canonical_title: string;
    type: string;
  }>) {
    map.set(row.id, {
      canonicalTitle: row.canonical_title,
      type: row.type,
    });
  }
  return map;
}

/** Check how many candidates are IL subscription eligible */
async function countIlEligible(
  db: Db,
  titleIds: string[],
  providerIds: string[],
): Promise<number> {
  if (titleIds.length === 0) return 0;
  const idArray = `{${titleIds.join(",")}}`;
  const providerArray = `{${providerIds.join(",")}}`;
  const rows = await db.execute<{ cnt: string }>(sql`
    SELECT COUNT(DISTINCT title_id) AS cnt
    FROM availability_observations
    WHERE title_id = ANY(${idArray}::uuid[])
      AND country_code = 'IL'
      AND offer_type = 'SUBSCRIPTION'
      AND status IN ('VERIFIED', 'STALE')
      AND provider_id = ANY(${providerArray}::uuid[])
  `);
  return Number((rows as Array<{ cnt: string }>)[0]?.cnt ?? 0);
}

/** Compute p50 and p95 from an array of numbers */
function percentiles(values: number[]): { median: number; p95: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  return { median: p50, p95 };
}

/** Time a fetchAnnCandidates call N times, return times in ms */
async function timeFetchAnn(
  db: Db,
  params: Parameters<typeof fetchAnnCandidates>[1],
  runs: number,
): Promise<number[]> {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fetchAnnCandidates(db, params);
    times.push(performance.now() - start);
  }
  return times;
}

/** Jaccard similarity between two sets of titleIds */
function jaccard(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const id of setA) {
    if (setB.has(id)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

/** Print a top-10 result list */
function printResults(
  candidates: AnnCandidate[],
  titleMap: Map<string, { canonicalTitle: string; type: string }>,
  genreMap: Map<string, string[]>,
): void {
  candidates.slice(0, 10).forEach((c, i) => {
    const info = titleMap.get(c.titleId);
    const genres = (genreMap.get(c.titleId) ?? []).join(", ") || "—";
    console.log(
      `  ${String(i + 1).padStart(2)}. [${info?.type ?? "?"}] ${info?.canonicalTitle ?? c.titleId}`,
    );
    console.log(
      `      Genres: ${genres}`,
    );
    console.log(
      `      Score: ${c.score.toFixed(4)}  posSim: ${c.positiveSim.toFixed(4)}  negSim: ${c.negativeSim.toFixed(4)}  pop: ${c.popularity.toFixed(1)}`,
    );
  });
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const db = getDb();

  console.log("═══════════════════════════════════════════════════════");
  console.log("  WhereToWatch — Recommendation Engine Verification");
  console.log("═══════════════════════════════════════════════════════\n");

  // Get all active provider IDs
  const providerIds = await getProviderIds(db);
  console.log(`Active providers: ${providerIds.length}`);
  if (providerIds.length === 0) {
    console.error("No active providers found. Aborting.");
    process.exit(1);
  }

  // ── List all available genre slugs for reference ─────────────────────────
  const allGenres = await db.execute<{ slug: string; name: string }>(sql`
    SELECT slug, name FROM genres ORDER BY name LIMIT 50
  `);
  console.log("\nAvailable genres:");
  (allGenres as Array<{ slug: string; name: string }>).forEach((g) => {
    console.log(`  ${g.slug} → ${g.name}`);
  });

  // ── Collect all profile results for Jaccard + latency ────────────────────
  const profileResults: {
    name: string;
    titleIds: string[];
    annParams?: Parameters<typeof fetchAnnCandidates>[1];
  }[] = [];

  // ══════════════════════════════════════════════════════════════════════════
  // Profile 1 — Drama/Thriller fan
  // ══════════════════════════════════════════════════════════════════════════
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Profile 1 — Drama/Thriller Fan");
  console.log("═══════════════════════════════════════════════════════");

  const dramaSlugs = ["drama", "thriller", "crime"];
  const dramaTitles = await getTitleIdsByGenre(db, dramaSlugs, 3);
  console.log(
    `Seed titles: ${dramaTitles.map((t) => t.canonical_title).join(", ")}`,
  );

  const dramaEmbeddingMap = await fetchEmbeddings(
    db,
    dramaTitles.map((t) => t.id),
  );
  const dramaVec = buildTasteVector(Array.from(dramaEmbeddingMap.values()));

  let profile1Results: AnnCandidate[] = [];
  if (dramaVec) {
    const p1Params: Parameters<typeof fetchAnnCandidates>[1] = {
      posVec: dramaVec,
      negVec: null,
      providerIds,
      countryCode: "IL",
      excludedIds: dramaTitles.map((t) => t.id),
      limit: 10,
    };
    profile1Results = await fetchAnnCandidates(db, p1Params);
    profileResults.push({
      name: "Drama/Thriller",
      titleIds: profile1Results.map((c) => c.titleId),
      annParams: p1Params,
    });
  } else {
    console.log("Could not build drama taste vector.");
    profileResults.push({ name: "Drama/Thriller", titleIds: [] });
  }

  const p1TitleIds = profile1Results.map((c) => c.titleId);
  const p1TitleMap = await fetchTitles(db, p1TitleIds);
  const p1GenreMap = await fetchGenresForTitles(db, p1TitleIds);
  const p1Eligible = await countIlEligible(db, p1TitleIds, providerIds);
  printResults(profile1Results, p1TitleMap, p1GenreMap);
  console.log(`\n  IL-subscription-eligible: ${p1Eligible}/${profile1Results.length}`);

  // ══════════════════════════════════════════════════════════════════════════
  // Profile 2 — Comedy/Romance fan
  // ══════════════════════════════════════════════════════════════════════════
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Profile 2 — Comedy/Romance Fan");
  console.log("═══════════════════════════════════════════════════════");

  const comedySlugs = ["comedy", "romance"];
  const comedyTitles = await getTitleIdsByGenre(db, comedySlugs, 3);
  console.log(
    `Seed titles: ${comedyTitles.map((t) => t.canonical_title).join(", ")}`,
  );

  const comedyEmbeddingMap = await fetchEmbeddings(
    db,
    comedyTitles.map((t) => t.id),
  );
  const comedyVec = buildTasteVector(Array.from(comedyEmbeddingMap.values()));

  let profile2Results: AnnCandidate[] = [];
  if (comedyVec) {
    const p2Params: Parameters<typeof fetchAnnCandidates>[1] = {
      posVec: comedyVec,
      negVec: null,
      providerIds,
      countryCode: "IL",
      excludedIds: comedyTitles.map((t) => t.id),
      limit: 10,
    };
    profile2Results = await fetchAnnCandidates(db, p2Params);
    profileResults.push({
      name: "Comedy/Romance",
      titleIds: profile2Results.map((c) => c.titleId),
      annParams: p2Params,
    });
  } else {
    console.log("Could not build comedy taste vector.");
    profileResults.push({ name: "Comedy/Romance", titleIds: [] });
  }

  const p2TitleIds = profile2Results.map((c) => c.titleId);
  const p2TitleMap = await fetchTitles(db, p2TitleIds);
  const p2GenreMap = await fetchGenresForTitles(db, p2TitleIds);
  const p2Eligible = await countIlEligible(db, p2TitleIds, providerIds);
  printResults(profile2Results, p2TitleMap, p2GenreMap);
  console.log(`\n  IL-subscription-eligible: ${p2Eligible}/${profile2Results.length}`);

  // ══════════════════════════════════════════════════════════════════════════
  // Profile 3 — Documentary fan
  // ══════════════════════════════════════════════════════════════════════════
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Profile 3 — Documentary Fan");
  console.log("═══════════════════════════════════════════════════════");

  const docuSlugs = ["documentary"];
  const docuTitles = await getTitleIdsByGenre(db, docuSlugs, 3);
  console.log(
    `Seed titles: ${docuTitles.map((t) => t.canonical_title).join(", ")}`,
  );

  const docuEmbeddingMap = await fetchEmbeddings(
    db,
    docuTitles.map((t) => t.id),
  );
  const docuVec = buildTasteVector(Array.from(docuEmbeddingMap.values()));

  let profile3Results: AnnCandidate[] = [];
  if (docuVec) {
    const p3Params: Parameters<typeof fetchAnnCandidates>[1] = {
      posVec: docuVec,
      negVec: null,
      providerIds,
      countryCode: "IL",
      excludedIds: docuTitles.map((t) => t.id),
      limit: 10,
    };
    profile3Results = await fetchAnnCandidates(db, p3Params);
    profileResults.push({
      name: "Documentary",
      titleIds: profile3Results.map((c) => c.titleId),
      annParams: p3Params,
    });
  } else {
    console.log("Could not build documentary taste vector.");
    profileResults.push({ name: "Documentary", titleIds: [] });
  }

  const p3TitleIds = profile3Results.map((c) => c.titleId);
  const p3TitleMap = await fetchTitles(db, p3TitleIds);
  const p3GenreMap = await fetchGenresForTitles(db, p3TitleIds);
  const p3Eligible = await countIlEligible(db, p3TitleIds, providerIds);
  printResults(profile3Results, p3TitleMap, p3GenreMap);
  console.log(`\n  IL-subscription-eligible: ${p3Eligible}/${profile3Results.length}`);

  // ══════════════════════════════════════════════════════════════════════════
  // Profile 4 — Cold start (new user, no taste vector)
  // ══════════════════════════════════════════════════════════════════════════
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Profile 4 — Cold Start (New User)");
  console.log("═══════════════════════════════════════════════════════");

  const profile4Results = await fetchColdStartCandidates(db, {
    providerIds,
    countryCode: "IL",
    excludedIds: [],
    preferredGenreIds: [],
    limit: 10,
  });
  profileResults.push({
    name: "Cold Start",
    titleIds: profile4Results.map((c) => c.titleId),
  });

  const p4TitleIds = profile4Results.map((c) => c.titleId);
  const p4TitleMap = await fetchTitles(db, p4TitleIds);
  const p4GenreMap = await fetchGenresForTitles(db, p4TitleIds);
  const p4Eligible = await countIlEligible(db, p4TitleIds, providerIds);
  printResults(profile4Results, p4TitleMap, p4GenreMap);
  console.log(`\n  IL-subscription-eligible: ${p4Eligible}/${profile4Results.length}`);

  // ══════════════════════════════════════════════════════════════════════════
  // Profile 5 — Negative ratings (action/thriller repulsion, drama positive)
  // ══════════════════════════════════════════════════════════════════════════
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Profile 5 — Negative Signals (action/thriller repulsion)");
  console.log("═══════════════════════════════════════════════════════");

  // Negative signal: action/thriller titles
  const actionSlugs = ["action", "adventure"];
  const actionTitles = await getTitleIdsByGenre(db, actionSlugs, 3);
  console.log(
    `Negative seed titles: ${actionTitles.map((t) => t.canonical_title).join(", ")}`,
  );

  const actionEmbeddingMap = await fetchEmbeddings(
    db,
    actionTitles.map((t) => t.id),
  );
  const actionVec = buildTasteVector(Array.from(actionEmbeddingMap.values()));

  // Positive signal: drama (reuse from profile 1)
  let profile5Results: AnnCandidate[] = [];
  if (dramaVec && actionVec) {
    const p5Params: Parameters<typeof fetchAnnCandidates>[1] = {
      posVec: dramaVec,
      negVec: actionVec,
      providerIds,
      countryCode: "IL",
      excludedIds: [
        ...dramaTitles.map((t) => t.id),
        ...actionTitles.map((t) => t.id),
      ],
      limit: 10,
    };
    profile5Results = await fetchAnnCandidates(db, p5Params);
    profileResults.push({
      name: "Negative Signals",
      titleIds: profile5Results.map((c) => c.titleId),
      annParams: p5Params,
    });
  } else {
    console.log("Could not build taste vectors for profile 5.");
    profileResults.push({ name: "Negative Signals", titleIds: [] });
  }

  const p5TitleIds = profile5Results.map((c) => c.titleId);
  const p5TitleMap = await fetchTitles(db, p5TitleIds);
  const p5GenreMap = await fetchGenresForTitles(db, p5TitleIds);
  const p5Eligible = await countIlEligible(db, p5TitleIds, providerIds);
  printResults(profile5Results, p5TitleMap, p5GenreMap);
  console.log(`\n  IL-subscription-eligible: ${p5Eligible}/${profile5Results.length}`);

  // ══════════════════════════════════════════════════════════════════════════
  // Jaccard similarity between profiles 1, 2, 3
  // ══════════════════════════════════════════════════════════════════════════
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Pairwise Jaccard Similarity (top-10 sets)");
  console.log("═══════════════════════════════════════════════════════");

  const p1Ids = profileResults[0]?.titleIds ?? [];
  const p2Ids = profileResults[1]?.titleIds ?? [];
  const p3Ids = profileResults[2]?.titleIds ?? [];

  const j12 = jaccard(p1Ids, p2Ids);
  const j13 = jaccard(p1Ids, p3Ids);
  const j23 = jaccard(p2Ids, p3Ids);

  const overlap12 = p1Ids.filter((id) => p2Ids.includes(id)).length;
  const overlap13 = p1Ids.filter((id) => p3Ids.includes(id)).length;
  const overlap23 = p2Ids.filter((id) => p3Ids.includes(id)).length;

  console.log(
    `  Profile 1 (Drama) vs Profile 2 (Comedy):     ${overlap12}/10 titles in common  (Jaccard: ${j12.toFixed(3)})`,
  );
  console.log(
    `  Profile 1 (Drama) vs Profile 3 (Docu):       ${overlap13}/10 titles in common  (Jaccard: ${j13.toFixed(3)})`,
  );
  console.log(
    `  Profile 2 (Comedy) vs Profile 3 (Docu):      ${overlap23}/10 titles in common  (Jaccard: ${j23.toFixed(3)})`,
  );

  // ══════════════════════════════════════════════════════════════════════════
  // Latency benchmarks (5 runs per ANN profile)
  // ══════════════════════════════════════════════════════════════════════════
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Latency Benchmarks (fetchAnnCandidates — 5 runs each)");
  console.log("═══════════════════════════════════════════════════════");

  for (const profile of profileResults) {
    if (!profile.annParams) {
      console.log(`  ${profile.name}: skipped (cold start / no ANN params)`);
      continue;
    }
    const times = await timeFetchAnn(db, profile.annParams, 5);
    const { median, p95 } = percentiles(times);
    console.log(
      `  ${profile.name.padEnd(20)} median: ${median.toFixed(0)}ms   p95: ${p95.toFixed(0)}ms   runs: [${times.map((t) => t.toFixed(0)).join(", ")}]ms`,
    );
  }

  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Verification complete.");
  console.log("═══════════════════════════════════════════════════════");

  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
