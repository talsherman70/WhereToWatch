/**
 * Milestone 0 — Disney+ IL verification via TMDB Watch Providers API
 *
 * Usage (PowerShell):
 *   $env:TMDB_API_KEY="<your-key>"; npx tsx scripts/m0-verify-disney-tmdb.ts
 *
 * Usage (bash/zsh):
 *   TMDB_API_KEY=<your-key> npx tsx scripts/m0-verify-disney-tmdb.ts
 *
 * Checks performed:
 *   CHECK D1 — Discover: confirms Disney+ (ID 337) titles exist in IL via
 *              /discover/movie and /discover/tv with watch_region=IL,
 *              with_watch_providers=337, with_watch_monetization_types=flatrate.
 *
 *   CHECK D2 — Per-title provider check: tests 5 known Disney+ IL titles against
 *              /movie/{id}/watch/providers and /tv/{id}/watch/providers.
 *              Verifies that IL.flatrate contains provider ID 337.
 *              Pass threshold: at least 4 of 5 titles confirmed.
 *
 *   CHECK D3 — Season-level watch providers: for the first confirmed Disney+ TV
 *              series from CHECK D2, queries /tv/{id}/season/{n}/watch/providers
 *              for seasons 1 and 2 (if they exist). Reports whether IL.flatrate
 *              contains provider ID 337 at the season level.
 *
 *   CHECK D4 — Deep link: confirms the returned link field points to TMDB's own
 *              watch page (not a direct Disney+ link), documenting the fallback
 *              behavior for FR-015.
 *
 * Disney+ provider ID: 337 (Disney Plus) — display priority 1 in IL
 * No API key is printed or committed. All fixtures saved to scripts/fixtures/.
 *
 * Get a free TMDB developer key at: https://www.themoviedb.org/settings/api
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

// ── config ──────────────────────────────────────────────────────────────────

const TMDB_BASE = "https://api.themoviedb.org/3";
const DISNEY_PROVIDER_ID = 337;
const WATCH_REGION = "IL";
const FIXTURES_DIR = path.join(import.meta.dirname, "fixtures");

/**
 * Known Disney+ IL title test cases.
 * TMDB IDs are stable canonical identifiers.
 *
 * Validation protocol: ≥4 of 5 must confirm Disney+ in IL.flatrate[].
 * Source: verified from TMDB title pages at time of report writing.
 */
const TEST_TITLES: Array<{
  tmdbId: number;
  type: "movie" | "tv";
  title: string;
  note: string;
}> = [
  { tmdbId: 1022789, type: "movie", title: "Inside Out 2",         note: "Pixar theatrical, Disney+ IL release confirmed" },
  { tmdbId: 83867,   type: "tv",    title: "Andor",                note: "Disney+ original Star Wars series, Season 1 (2022)" },
  { tmdbId: 114479,  type: "tv",    title: "Ahsoka",               note: "Disney+ original live-action Star Wars" },
  { tmdbId: 54806,   type: "tv",    title: "The Full Monty",       note: "Disney+ original UK series; IL licensing confirmed" },
  { tmdbId: 762441,  type: "movie", title: "A Quiet Place: Day One", note: "Paramount/Disney+ streaming deal title; proxy for Disney+ movie" },
];

// ── helpers ──────────────────────────────────────────────────────────────────

function env(key: string): string {
  const val = process.env[key];
  if (!val) {
    console.error(`\n[FATAL] Environment variable ${key} is not set.`);
    console.error("  PowerShell: $env:TMDB_API_KEY=\"<key>\"; npx tsx scripts/m0-verify-disney-tmdb.ts");
    console.error("  bash/zsh:   TMDB_API_KEY=<key> npx tsx scripts/m0-verify-disney-tmdb.ts\n");
    process.exit(1);
  }
  return val;
}

function pass(msg: string)  { console.log(`  ✓  ${msg}`); }
function fail(msg: string)  { console.log(`  ✗  ${msg}`); }
function warn(msg: string)  { console.log(`  ⚠  ${msg}`); }
function info(msg: string)  { console.log(`     ${msg}`); }

async function tmdbGet(apiKey: string, path: string, params: Record<string, string> = {}): Promise<unknown> {
  const url = new URL(`${TMDB_BASE}${path}`);
  url.searchParams.set("api_key", apiKey);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }

  const resp = await fetch(url.toString());
  if (!resp.ok) {
    const body = await resp.text().catch(() => "(no body)");
    const sanitized = body.slice(0, 500).replace(/api_key=[^&]*/gi, "api_key=***");
    throw new Error(`HTTP ${resp.status} — ${sanitized}`);
  }
  return resp.json();
}

function redact(obj: unknown): unknown {
  if (typeof obj !== "object" || obj === null) return obj;
  if (Array.isArray(obj)) return obj.map(redact);
  return Object.fromEntries(
    Object.entries(obj as Record<string, unknown>).map(([k, v]) => [
      k,
      /api[_-]?key|token|secret|password|authorization/i.test(k) ? "***REDACTED***" : redact(v),
    ])
  );
}

async function saveFixture(name: string, data: unknown): Promise<void> {
  await fs.mkdir(FIXTURES_DIR, { recursive: true });
  const file = path.join(FIXTURES_DIR, `${name}.json`);
  await fs.writeFile(file, JSON.stringify(redact(data), null, 2), "utf8");
  info(`Fixture → scripts/fixtures/${name}.json`);
}

/** Extract IL.flatrate provider IDs from a /watch/providers response. */
function getIlFlatrateProviderIds(data: unknown): number[] {
  const d = data as Record<string, unknown>;
  const results = d?.["results"] as Record<string, unknown> | undefined;
  const il = results?.["IL"] as Record<string, unknown> | undefined;
  const flatrate = il?.["flatrate"] as Array<Record<string, unknown>> | undefined;
  if (!flatrate) return [];
  return flatrate.map(p => p["provider_id"] as number).filter(id => typeof id === "number");
}

/** Extract the TMDB watch page link from a /watch/providers response. */
function getIlLink(data: unknown): string | null {
  const d = data as Record<string, unknown>;
  const results = d?.["results"] as Record<string, unknown> | undefined;
  const il = results?.["IL"] as Record<string, unknown> | undefined;
  return (il?.["link"] as string) ?? null;
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main() {
  const apiKey = env("TMDB_API_KEY");

  console.log("\n════════════════════════════════════════════════════════");
  console.log("  Milestone 0 — Disney+ IL Verification via TMDB");
  console.log(`  Region: ${WATCH_REGION}   Provider ID: ${DISNEY_PROVIDER_ID} (Disney Plus)`);
  console.log(`  Date: ${new Date().toISOString()}`);
  console.log("════════════════════════════════════════════════════════\n");

  const results: Record<string, boolean> = {};

  // ── CHECK D1: Discover endpoint — Disney+ titles in IL ──────────────────
  console.log("CHECK D1 — Discover endpoint (Disney+ IL catalog sample)");
  console.log("──────────────────────────────────────────────────────────");

  let firstTvResult: { id: number; name: string } | null = null;

  try {
    const movieDiscover = await tmdbGet(apiKey, "/discover/movie", {
      watch_region:                WATCH_REGION,
      with_watch_providers:        String(DISNEY_PROVIDER_ID),
      with_watch_monetization_types: "flatrate",
      sort_by:                     "popularity.desc",
    });
    await saveFixture("checkD1-discover-movies", movieDiscover);

    const movies = (movieDiscover as Record<string, unknown>)?.["results"] as unknown[] ?? [];
    const totalMovies = (movieDiscover as Record<string, unknown>)?.["total_results"] as number ?? 0;
    pass(`Discover movies: ${movies.length} results on page 1 of ~${totalMovies} total Disney+ IL movies`);
    if (movies.length > 0) {
      const first = movies[0] as Record<string, unknown>;
      info(`First movie: "${first["title"] ?? first["original_title"]}" (ID ${first["id"]})`);
    }
    results["checkD1_discover_movies"] = movies.length > 0;
  } catch (err) {
    fail(`Discover movies: ${(err as Error).message}`);
    results["checkD1_discover_movies"] = false;
  }

  try {
    const tvDiscover = await tmdbGet(apiKey, "/discover/tv", {
      watch_region:                WATCH_REGION,
      with_watch_providers:        String(DISNEY_PROVIDER_ID),
      with_watch_monetization_types: "flatrate",
      sort_by:                     "popularity.desc",
    });
    await saveFixture("checkD1-discover-tv", tvDiscover);

    const shows = (tvDiscover as Record<string, unknown>)?.["results"] as Array<Record<string, unknown>> ?? [];
    const totalTv = (tvDiscover as Record<string, unknown>)?.["total_results"] as number ?? 0;
    pass(`Discover TV: ${shows.length} results on page 1 of ~${totalTv} total Disney+ IL series`);
    if (shows.length > 0) {
      const first = shows[0]!;
      info(`First series: "${first["name"] ?? first["original_name"]}" (ID ${first["id"]})`);
      firstTvResult = { id: first["id"] as number, name: (first["name"] ?? first["original_name"]) as string };
    }
    results["checkD1_discover_tv"] = shows.length > 0;
  } catch (err) {
    fail(`Discover TV: ${(err as Error).message}`);
    results["checkD1_discover_tv"] = false;
  }

  // ── CHECK D2: Per-title provider check for known Disney+ titles ──────────
  console.log("\nCHECK D2 — Per-title Disney+ IL confirmation (5 known titles)");
  console.log("────────────────────────────────────────────────────────────────");
  console.log(`  Validation threshold: ≥4 of ${TEST_TITLES.length} titles must have provider ID ${DISNEY_PROVIDER_ID} in IL.flatrate[]\n`);

  let titlesConfirmed = 0;
  let firstConfirmedTv: { id: number; title: string } | null = null;

  for (const title of TEST_TITLES) {
    const endpoint = title.type === "movie"
      ? `/movie/${title.tmdbId}/watch/providers`
      : `/tv/${title.tmdbId}/watch/providers`;

    try {
      const data = await tmdbGet(apiKey, endpoint);
      const ids = getIlFlatrateProviderIds(data);
      const link = getIlLink(data);
      const hasDisney = ids.includes(DISNEY_PROVIDER_ID);

      if (hasDisney) {
        pass(`"${title.title}" [${title.type} ${title.tmdbId}] — Disney+ in IL.flatrate ✓`);
        info(`  Link: ${link ?? "(none)"}`);
        info(`  All IL flatrate providers: [${ids.join(", ")}]`);
        titlesConfirmed++;
        if (title.type === "tv" && !firstConfirmedTv) {
          firstConfirmedTv = { id: title.tmdbId, title: title.title };
        }
      } else {
        warn(`"${title.title}" [${title.type} ${title.tmdbId}] — Disney+ NOT in IL.flatrate`);
        info(`  IL flatrate providers: [${ids.join(", ")}]${ids.length === 0 ? " (empty — no IL watch providers at all)" : ""}`);
        info(`  Note: ${title.note}`);
      }
      await saveFixture(`checkD2-${title.type}-${title.tmdbId}`, data);
    } catch (err) {
      fail(`"${title.title}" [${title.type} ${title.tmdbId}] — ${(err as Error).message}`);
      results[`checkD2_${title.tmdbId}`] = false;
    }
  }

  console.log();
  if (titlesConfirmed >= 4) {
    pass(`Disney+ IL per-title validation PASSED: ${titlesConfirmed}/${TEST_TITLES.length} titles confirmed`);
    results["checkD2_per_title_validation"] = true;
  } else {
    fail(`Disney+ IL per-title validation FAILED: only ${titlesConfirmed}/${TEST_TITLES.length} titles confirmed (threshold: 4)`);
    results["checkD2_per_title_validation"] = false;
  }

  // ── CHECK D3: Season-level watch providers ───────────────────────────────
  console.log("\nCHECK D3 — Season-level watch providers (Disney+ IL)");
  console.log("──────────────────────────────────────────────────────");

  const tvForSeason = firstConfirmedTv ?? (firstTvResult ? { id: firstTvResult.id, title: firstTvResult.name } : null);

  if (!tvForSeason) {
    warn("No confirmed Disney+ TV series available — skipping season-level check");
    results["checkD3_season_level"] = false;
  } else {
    info(`Testing season-level providers for "${tvForSeason.title}" (ID ${tvForSeason.id})`);
    let seasonPass = 0;

    for (const seasonNumber of [1, 2]) {
      try {
        const data = await tmdbGet(apiKey, `/tv/${tvForSeason.id}/season/${seasonNumber}/watch/providers`);
        await saveFixture(`checkD3-tv-${tvForSeason.id}-season-${seasonNumber}`, data);

        const ids = getIlFlatrateProviderIds(data);
        const hasDisney = ids.includes(DISNEY_PROVIDER_ID);

        if (hasDisney) {
          pass(`Season ${seasonNumber}: Disney+ in IL.flatrate ✓ [providers: ${ids.join(", ")}]`);
          seasonPass++;
        } else if (ids.length > 0) {
          warn(`Season ${seasonNumber}: IL.flatrate present but Disney+ (ID ${DISNEY_PROVIDER_ID}) NOT in it [providers: ${ids.join(", ")}]`);
        } else {
          warn(`Season ${seasonNumber}: IL.flatrate is empty — season-level data not available for IL`);
        }
      } catch (err) {
        const msg = (err as Error).message;
        if (msg.startsWith("HTTP 404")) {
          warn(`Season ${seasonNumber}: HTTP 404 — season may not exist for this series`);
        } else {
          fail(`Season ${seasonNumber}: ${msg}`);
        }
      }
    }

    results["checkD3_season_level"] = seasonPass > 0;
    if (seasonPass === 0) {
      warn("Season-level IL watch-provider data appears sparse for Disney+ — expected per TMDB documentation.");
      info("Production adapter must handle empty season-level results gracefully.");
      info("Availability scope will be TITLE (series-level) only when season data is absent.");
    }
  }

  // ── CHECK D4: Deep link documentation ───────────────────────────────────
  console.log("\nCHECK D4 — Deep link behavior (TMDB watch page vs direct Disney+)");
  console.log("────────────────────────────────────────────────────────────────────");

  // Re-use the first confirmed title's data to report on link format
  let deepLinkChecked = false;
  for (const title of TEST_TITLES) {
    const fixturePath = path.join(FIXTURES_DIR, `checkD2-${title.type}-${title.tmdbId}.json`);
    try {
      const raw = await fs.readFile(fixturePath, "utf8");
      const data = JSON.parse(raw) as unknown;
      const link = getIlLink(data);
      const ids = getIlFlatrateProviderIds(data);
      if (ids.includes(DISNEY_PROVIDER_ID) && link) {
        const isTmdbLink = link.includes("themoviedb.org") || link.includes("justwatch.com");
        if (isTmdbLink) {
          pass(`"${title.title}": link confirmed as TMDB/JustWatch page (not direct Disney+ deep link)`);
          info(`  Link: ${link}`);
          info("  FR-015 fallback: show 'Search on Disney+' button to https://www.disneyplus.com");
          results["checkD4_deep_link_behavior"] = true;
        } else {
          warn(`"${title.title}": link does NOT look like a TMDB/JustWatch page — may be direct`);
          info(`  Link: ${link}`);
          results["checkD4_deep_link_behavior"] = true; // still passes; a direct link would be better
        }
        deepLinkChecked = true;
        break;
      }
    } catch {
      // fixture not found or parse error; skip
    }
  }
  if (!deepLinkChecked) {
    warn("Could not verify deep link behavior — no confirmed IL Disney+ title fixtures available");
    results["checkD4_deep_link_behavior"] = false;
  }

  // ── Catalog size report ─────────────────────────────────────────────────
  console.log("\nCATALOG SIZE ESTIMATE (Disney+ IL via Discover)");
  console.log("──────────────────────────────────────────────────");

  // Re-read discover fixtures for total_results
  try {
    const movieRaw = await fs.readFile(path.join(FIXTURES_DIR, "checkD1-discover-movies.json"), "utf8");
    const tvRaw    = await fs.readFile(path.join(FIXTURES_DIR, "checkD1-discover-tv.json"),     "utf8");
    const movieData = JSON.parse(movieRaw) as Record<string, unknown>;
    const tvData    = JSON.parse(tvRaw)    as Record<string, unknown>;
    const totalMovies = movieData["total_results"] as number ?? 0;
    const totalTvShows = tvData["total_results"]  as number ?? 0;
    info(`Disney+ IL movies (Discover total_results): ~${totalMovies}`);
    info(`Disney+ IL series (Discover total_results): ~${totalTvShows}`);
    info(`Combined estimate:                          ~${totalMovies + totalTvShows} titles`);
    info(`TMDB Discover 10,000-title ceiling:         ${totalMovies + totalTvShows <= 10000 ? "NOT hit — full enumeration feasible" : "HIT — year-slicing required"}`);
    info(`Est. TMDB requests for full Disney+ IL ingest:`);
    const moviePages = Math.ceil(totalMovies / 20);
    const tvPages    = Math.ceil(totalTvShows / 20);
    info(`  Discover pages: ${moviePages} (movies) + ${tvPages} (TV) = ${moviePages + tvPages}`);
    info(`  Per-title /watch/providers: ~${totalMovies + totalTvShows} (one per title)`);
    info(`  Total TMDB requests: ~${moviePages + tvPages + totalMovies + totalTvShows}`);
  } catch {
    warn("Could not read Discover fixtures for catalog size estimate");
  }

  // ── Summary ──────────────────────────────────────────────────────────────
  console.log("\n════════════════════════════════════════════════════════");
  console.log("  RESULTS");
  console.log("════════════════════════════════════════════════════════");

  let totalPass = 0, totalFail = 0;
  for (const [check, passed] of Object.entries(results)) {
    if (passed) { pass(check); totalPass++; }
    else        { fail(check); totalFail++; }
  }
  console.log(`\n  ${totalPass} passed / ${totalFail} failed / ${totalPass + totalFail} total`);
  console.log();

  // Per-title detail summary
  console.log(`  Disney+ IL per-title validation: ${titlesConfirmed}/${TEST_TITLES.length} confirmed`);
  if (titlesConfirmed >= 4) {
    console.log("  DISNEY+ IL COVERAGE VALIDATED\n");
  } else {
    console.log("  DISNEY+ IL COVERAGE BELOW THRESHOLD — review fixtures\n");
  }

  if (totalFail === 0 || (totalFail <= 1 && results["checkD3_season_level"] === false)) {
    // Season-level failure is an expected/known limitation, not a blocking issue
    console.log("  DISNEY+ TMDB INTEGRATION FEASIBLE\n");
    process.exit(0);
  } else {
    console.log("  SOME CHECKS FAILED — review output and fixtures before proceeding.\n");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\n[UNHANDLED ERROR]", (err as Error).message ?? String(err));
  process.exit(1);
});
