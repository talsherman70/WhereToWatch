/**
 * Milestone 0 — Live API verification script
 *
 * Usage (PowerShell):
 *   $env:MOTN_API_KEY="<your-key>"; npx tsx scripts/m0-verify.ts
 *
 * Usage (bash/zsh):
 *   MOTN_API_KEY=<your-key> npx tsx scripts/m0-verify.ts
 *
 * Checks performed:
 *   CHECK 1 — Countries endpoint: confirms IL is supported and lists all provider slugs.
 *   CHECK 2 — Subscription filtering: fetches first page per provider, verifies every result
 *              carries a subscription streamingOption for that provider in IL. Subscription
 *              type is filtered CLIENT-SIDE from the full streamingOptions — catalogs param
 *              accepts only the bare service slug (e.g. "netflix"), not "netflix:subscription".
 *   CHECK 3 — Season-level streamingOptions: fetches one Netflix series with
 *              seriesGranularity="season" and confirms per-season options are present.
 *   CHECK 4 — Deep links: confirms the guaranteed `link` field is populated on sampled titles.
 *   CHECK 5 — /changes endpoint: confirms incremental sync is reachable.
 *
 * Errors print HTTP status code + sanitized response body. No API key is printed or committed.
 * Fixtures are saved to scripts/fixtures/ for review.
 */

import {
  Client,
  Configuration,
  type Country,
  type SearchResult,
  type Show,
  type ChangesResult,
  ChangeType,
  ItemType,
  ShowType,
} from "streaming-availability";
import * as fs from "node:fs/promises";
import * as path from "node:path";

// ── config ─────────────────────────────────────────────────────────────────────

const COUNTRY = "il";

/**
 * Service slugs from the confirmed IL provider list (see check1-countries.json fixture).
 * These are the ONLY slugs that exist for IL — "disney" is absent.
 */
const TARGET_SERVICES: Record<string, string> = {
  netflix: "Netflix",
  prime:   "Prime Video",
  apple:   "Apple TV",
  hbo:     "Max (HBO Max)",
  disney:  "Disney+",   // expected to fail CHECK 1; kept here to report clearly
};

const FIXTURES_DIR = path.join(import.meta.dirname, "fixtures");

// ── helpers ───────────────────────────────────────────────────────────────────

function env(key: string): string {
  const val = process.env[key];
  if (!val) {
    console.error(`\n[FATAL] Environment variable ${key} is not set.`);
    console.error("  PowerShell: $env:MOTN_API_KEY=\"<key>\"; npx tsx scripts/m0-verify.ts");
    console.error("  bash/zsh:   MOTN_API_KEY=<key> npx tsx scripts/m0-verify.ts\n");
    process.exit(1);
  }
  return val;
}

function pass(msg: string)  { console.log(`  ✓  ${msg}`); }
function fail(msg: string)  { console.log(`  ✗  ${msg}`); }
function warn(msg: string)  { console.log(`  ⚠  ${msg}`); }
function info(msg: string)  { console.log(`     ${msg}`); }

/**
 * Extract a human-readable, non-credential error description from any thrown value.
 * Uses duck-typing to detect ResponseError (instanceof fails across module boundaries).
 */
async function describeError(err: unknown): Promise<string> {
  // Duck-type ResponseError: has .name === "ResponseError" and a Fetch Response on .response
  const e = err as Record<string, unknown>;
  if (e?.["name"] === "ResponseError" && e?.["response"] instanceof Response) {
    const resp = e["response"] as Response;
    const status = resp.status;
    let body = "(no body)";
    try {
      const raw = await resp.text();
      body = raw.slice(0, 500).replace(/"?api[_-]?key"?\s*:\s*"[^"]*"/gi, '"apiKey":"***"');
    } catch { /* body already consumed or unreadable */ }
    return `HTTP ${status} — ${body}`;
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

async function saveFixture(name: string, data: unknown): Promise<void> {
  await fs.mkdir(FIXTURES_DIR, { recursive: true });
  const file = path.join(FIXTURES_DIR, `${name}.json`);
  await fs.writeFile(file, JSON.stringify(redact(data), null, 2), "utf8");
  info(`Fixture → scripts/fixtures/${name}.json`);
}

function redact(obj: unknown): unknown {
  if (typeof obj !== "object" || obj === null) return obj;
  if (Array.isArray(obj)) return obj.map(redact);
  return Object.fromEntries(
    Object.entries(obj as Record<string, unknown>).map(([k, v]) => [
      k,
      /key|token|secret|password|authorization/i.test(k) ? "***REDACTED***" : redact(v),
    ])
  );
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main() {
  const apiKey = env("MOTN_API_KEY");
  const client = new Client(new Configuration({ apiKey }));

  console.log("\n════════════════════════════════════════════════════════");
  console.log("  Milestone 0 — Movie of the Night API Verification");
  console.log(`  Country: ${COUNTRY.toUpperCase()}   SDK: streaming-availability v4.5.0`);
  console.log(`  Date: ${new Date().toISOString()}`);
  console.log("════════════════════════════════════════════════════════\n");

  const results: Record<string, boolean> = {};

  // ── CHECK 1: Provider list for IL ──────────────────────────────────────────
  console.log("CHECK 1 — Providers available in Israel");
  console.log("─────────────────────────────────────────");

  let ilCountry: Country | undefined;
  try {
    const allCountries = await client.countriesApi.getCountries();
    await saveFixture("check1-countries", allCountries);
    ilCountry = allCountries[COUNTRY];
  } catch (err) {
    const desc = await describeError(err);
    fail(`getCountries failed: ${desc}`);
    console.log("\n[FATAL] Cannot reach API — aborting.\n");
    process.exit(1);
  }

  if (!ilCountry) {
    fail(`Country '${COUNTRY}' not found in response`);
    results["check1_il_supported"] = false;
  } else {
    pass(`Country '${COUNTRY}' (${ilCountry.name}) is supported`);
    results["check1_il_supported"] = true;

    info(`${ilCountry.services.length} services found in IL:`);
    for (const svc of ilCountry.services) {
      info(`  • ${svc.id.padEnd(16)} ${svc.name}`);
    }
    console.log();

    for (const [slug, displayName] of Object.entries(TARGET_SERVICES)) {
      const found = ilCountry.services.find((s) => s.id === slug);
      if (found) {
        pass(`${displayName} (${slug}) — present in IL`);
        results[`check1_${slug}`] = true;
      } else {
        fail(`${displayName} (${slug}) — ABSENT from IL provider list`);
        results[`check1_${slug}`] = false;
      }
    }
  }

  // ── DIAGNOSTIC: bare endpoint call with no catalogs filter ─────────────────
  // This isolates whether searchShowsByFilters works at all on this plan/key.
  console.log("\nDIAGNOSTIC — searchShowsByFilters (no catalogs filter, country only)");
  console.log("──────────────────────────────────────────────────────────────────────");
  try {
    const diagResult: SearchResult = await client.showsApi.searchShowsByFilters({
      country:  COUNTRY,
      showType: ShowType.Movie,
    });
    await saveFixture("diag-no-catalog-filter", diagResult);
    pass(`Endpoint reachable — ${diagResult.shows.length} movies returned (hasMore=${diagResult.hasMore})`);
    if (diagResult.shows.length > 0) {
      info(`First result: "${diagResult.shows[0]!.title}" — services in IL: ${
        (diagResult.shows[0]!.streamingOptions[COUNTRY] ?? []).map(o => `${o.service.id}:${o.type}`).join(", ") || "(none)"
      }`);
    }
    results["diag_endpoint_reachable"] = true;
  } catch (err) {
    const desc = await describeError(err);
    fail(`searchShowsByFilters (no filter) failed: ${desc}`);
    warn("If this is HTTP 401/403 the plan may not include this endpoint.");
    warn("If HTTP 400, there may be a required parameter missing.");
    results["diag_endpoint_reachable"] = false;
  }

  // ── CHECK 2: Subscription offer-type filtering per provider ────────────────
  console.log("\nCHECK 2 — Subscription offer-type filtering (first page per provider)");
  console.log("────────────────────────────────────────────────────────────────────────");
  console.log("  Note: catalogs param takes bare slug (\"netflix\"), NOT \"netflix:subscription\".");
  console.log("  Subscription filtering is applied client-side on streamingOptions[country].\n");

  const firstPageCounts: Record<string, { movies: number; series: number; moviesHasMore: boolean; seriesHasMore: boolean }> = {};

  for (const [slug, displayName] of Object.entries(TARGET_SERVICES)) {
    if (!results[`check1_${slug}`]) {
      warn(`Skipping ${displayName} (${slug}) — absent from IL`);
      continue;
    }

    try {
      // catalogs accepts bare service slug only — confirmed from official SDK examples
      const movieResult: SearchResult = await client.showsApi.searchShowsByFilters({
        country:  COUNTRY,
        catalogs: [slug],
        showType: ShowType.Movie,
      });
      const seriesResult: SearchResult = await client.showsApi.searchShowsByFilters({
        country:  COUNTRY,
        catalogs: [slug],
        showType: ShowType.Series,
      });

      await saveFixture(`check2-${slug}-movies`,  movieResult);
      await saveFixture(`check2-${slug}-series`,  seriesResult);

      const allShows: Show[] = [...movieResult.shows, ...seriesResult.shows];

      // Verify every returned title has at least one subscription option in IL for this service
      let subscriptionMissing = 0;
      for (const show of allShows) {
        const ilOptions = show.streamingOptions[COUNTRY] ?? [];
        const hasSub = ilOptions.some(o => o.service.id === slug && o.type === "subscription");
        if (!hasSub) subscriptionMissing++;
      }

      firstPageCounts[slug] = {
        movies:        movieResult.shows.length,
        series:        seriesResult.shows.length,
        moviesHasMore: movieResult.hasMore,
        seriesHasMore: seriesResult.hasMore,
      };

      if (allShows.length === 0) {
        warn(`${displayName}: 0 titles returned — catalog may be empty for IL`);
        results[`check2_${slug}`] = false;
      } else if (subscriptionMissing > 0) {
        warn(`${displayName}: ${subscriptionMissing}/${allShows.length} titles lack subscription offer — check fixture`);
        results[`check2_${slug}`] = false;
      } else {
        pass(`${displayName}: ${allShows.length} titles, all carry subscription offer in IL`);
        results[`check2_${slug}`] = true;
      }
    } catch (err) {
      const desc = await describeError(err);
      fail(`${displayName}: ${desc}`);
      results[`check2_${slug}`] = false;
    }
  }

  // ── CHECK 3: Season-level streamingOptions ─────────────────────────────────
  console.log("\nCHECK 3 — Season-level availability (seriesGranularity=season)");
  console.log("──────────────────────────────────────────────────────────────────");

  try {
    const seriesResult: SearchResult = await client.showsApi.searchShowsByFilters({
      country:  COUNTRY,
      catalogs: ["netflix"],
      showType: ShowType.Series,
    });

    const firstSeries = seriesResult.shows[0];
    if (!firstSeries) {
      warn("No Netflix series found on the first page — cannot test season-level data");
      results["check3_season_level"] = false;
    } else {
      const detail: Show = await client.showsApi.getShow({
        id:                firstSeries.id,
        country:           COUNTRY,
        seriesGranularity: "season",
      });
      await saveFixture("check3-series-detail", detail);

      const seasons = detail.seasons ?? [];
      if (seasons.length === 0) {
        warn(`"${detail.title}": seasons array empty (miniseries or data gap)`);
        results["check3_season_level"] = false;
      } else {
        const withIlOptions = seasons.filter(s => (s.streamingOptions[COUNTRY]?.length ?? 0) > 0);
        if (withIlOptions.length > 0) {
          pass(`"${detail.title}": ${seasons.length} seasons, ${withIlOptions.length} with IL streamingOptions`);
          results["check3_season_level"] = true;
        } else {
          warn(`"${detail.title}": ${seasons.length} seasons present but none have IL streamingOptions`);
          results["check3_season_level"] = false;
        }
      }
    }
  } catch (err) {
    const desc = await describeError(err);
    fail(`Season-level check: ${desc}`);
    results["check3_season_level"] = false;
  }

  // ── CHECK 4: Deep links ────────────────────────────────────────────────────
  console.log("\nCHECK 4 — Deep link presence");
  console.log("───────────────────────────────");

  try {
    const movieResult: SearchResult = await client.showsApi.searchShowsByFilters({
      country:  COUNTRY,
      catalogs: ["netflix"],
      showType: ShowType.Movie,
    });

    const sample = movieResult.shows.slice(0, 3);
    let deepLinksFound = 0;

    for (const show of sample) {
      const ilOptions = show.streamingOptions[COUNTRY] ?? [];
      const sub = ilOptions.find(o => o.service.id === "netflix" && o.type === "subscription");
      if (sub?.link) {
        pass(`"${show.title}" — ${sub.link}`);
        deepLinksFound++;
      } else {
        warn(`"${show.title}" — subscription option or link missing`);
      }
    }

    if (sample.length === 0) {
      warn("No movies returned — cannot verify deep links");
      results["check4_deep_links"] = false;
    } else {
      results["check4_deep_links"] = deepLinksFound > 0;
    }
  } catch (err) {
    const desc = await describeError(err);
    fail(`Deep link check: ${desc}`);
    results["check4_deep_links"] = false;
  }

  // ── CHECK 5: /changes endpoint ─────────────────────────────────────────────
  console.log("\nCHECK 5 — /changes endpoint (incremental refresh)");
  console.log("────────────────────────────────────────────────────");

  try {
    const sevenDaysAgo = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60;

    const changesResult: ChangesResult = await client.changesApi.getChanges({
      country:    COUNTRY,
      catalogs:   ["netflix"],
      changeType: ChangeType.New,
      itemType:   ItemType.Show,
      from:       sevenDaysAgo,
    });
    await saveFixture("check5-changes", changesResult);

    pass(
      `/changes: ${changesResult.changes.length} new Netflix IL items in last 7 days` +
      (changesResult.hasMore ? " (more pages available)" : "")
    );
    results["check5_changes"] = true;
  } catch (err) {
    const desc = await describeError(err);
    fail(`/changes: ${desc}`);
    results["check5_changes"] = false;
  }

  // ── Catalog size report ────────────────────────────────────────────────────
  if (Object.keys(firstPageCounts).length > 0) {
    console.log("\nCATALOG SIZE (first-page sample counts)");
    console.log("─────────────────────────────────────────");
    for (const [slug, c] of Object.entries(firstPageCounts)) {
      const name = TARGET_SERVICES[slug] ?? slug;
      info(`${name.padEnd(22)} ${String(c.movies).padStart(3)} movies${c.moviesHasMore ? "+" : " "}   ${String(c.series).padStart(3)} series${c.seriesHasMore ? "+" : ""}`);
    }
  }

  // ── Summary ────────────────────────────────────────────────────────────────
  console.log("\n════════════════════════════════════════════════════════");
  console.log("  RESULTS");
  console.log("════════════════════════════════════════════════════════");

  let totalPass = 0, totalFail = 0;
  for (const [check, passed] of Object.entries(results)) {
    if (passed) { pass(check); totalPass++; }
    else        { fail(check); totalFail++; }
  }
  console.log(`\n  ${totalPass} passed / ${totalFail} failed / ${totalPass + totalFail} total\n`);

  if (totalFail === 0) {
    console.log("  ALL CHECKS PASSED\n");
    process.exit(0);
  } else {
    console.log("  SOME CHECKS FAILED — review output and fixtures before proceeding.\n");
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error("\n[UNHANDLED ERROR]", await describeError(err));
  process.exit(1);
});
