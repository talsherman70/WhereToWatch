/**
 * M4 search benchmark and correctness verification.
 *
 * Tests lexical, semantic/hybrid, Hebrew, and eligibility invariants
 * directly against the live Supabase DB (bypasses HTTP layer).
 *
 * Usage:
 *   npx tsx --env-file .env.local scripts/bench-search.ts
 *
 * OpenAI calls: ~8 query embeddings (~200 tokens total, ~$0.000004)
 * No LLM intent calls (benchmark queries are intentionally chosen to avoid them)
 */

import { getDb } from "../src/lib/db";
import { hybridSearch } from "../src/modules/search/hybrid";
import { resolveProviderSlugsToIds } from "../src/modules/profiles/service";

const DEFAULT_COUNTRY = "IL";
const PROVIDER_SLUGS = ["netflix", "prime", "hbo", "apple"]; // all 4 providers

interface BenchResult {
  query: string;
  category: string;
  searchMode: string;
  degraded: boolean;
  resultCount: number;
  topTitle: string | null;
  topTitleIsExactMatch: boolean;
  allEligible: boolean;
  eligibilityViolations: string[];
  latencyMs: number;
  error?: string;
}

async function runQuery(
  db: ReturnType<typeof getDb>,
  providerIds: string[],
  query: string,
  category: string,
  expectExactMatch?: string,
): Promise<BenchResult> {
  const start = performance.now();

  try {
    const result = await hybridSearch(db, {
      query,
      providerIds,
      countryCode: DEFAULT_COUNTRY,
      limit: 20,
    });

    const latencyMs = Math.round(performance.now() - start);

    const topTitle = result.items[0]?.canonicalTitle ?? null;
    const topTitleIsExactMatch = expectExactMatch != null
      ? topTitle?.toLowerCase() === expectExactMatch.toLowerCase()
      : false;

    // Eligibility check: every item must have at least one availability entry
    const eligibilityViolations = result.items
      .filter((item) => item.availability.length === 0)
      .map((item) => item.canonicalTitle);

    return {
      query,
      category,
      searchMode: result.searchMode,
      degraded: result.degraded,
      resultCount: result.items.length,
      topTitle,
      topTitleIsExactMatch,
      allEligible: eligibilityViolations.length === 0,
      eligibilityViolations,
      latencyMs,
    };
  } catch (err) {
    return {
      query,
      category,
      searchMode: "ERROR",
      degraded: true,
      resultCount: 0,
      topTitle: null,
      topTitleIsExactMatch: false,
      allEligible: true,
      eligibilityViolations: [],
      latencyMs: Math.round(performance.now() - start),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main(): Promise<void> {
  console.log("── M4 Search Benchmark ──────────────────────────────────────");
  console.log(`Country: ${DEFAULT_COUNTRY} | Providers: ${PROVIDER_SLUGS.join(", ")}`);
  console.log(`Note: Latency includes Supabase round-trip from local machine.`);
  console.log(`      Production latency (co-located) will differ — ESTIMATE only.\n`);

  const db = getDb();

  // Resolve provider slugs to IDs
  const resolvedProviders = await resolveProviderSlugsToIds(db, PROVIDER_SLUGS);
  if (resolvedProviders.length === 0) {
    console.error("ERROR: No providers resolved. Check DB seeding.");
    process.exit(1);
  }
  const providerIds = resolvedProviders.map((p) => p.id);
  console.log(`Resolved ${resolvedProviders.length} providers: ${resolvedProviders.map((p) => p.slug).join(", ")}\n`);

  // ── Test cases ─────────────────────────────────────────────────────────────

  const tests: Array<{
    query: string;
    category: string;
    expectExactMatch?: string;
    expectNonEmpty: boolean;
    expectMode?: "LEXICAL" | "SEMANTIC";
  }> = [
    // Exact title lookups — should be LEXICAL, exact match at rank 1
    { query: "Inception",         category: "exact-title", expectExactMatch: "Inception",        expectNonEmpty: true, expectMode: "LEXICAL" },
    { query: "Breaking Bad",      category: "exact-title", expectExactMatch: "Breaking Bad",      expectNonEmpty: true, expectMode: "LEXICAL" },
    { query: "Squid Game",        category: "exact-title", expectExactMatch: "Squid Game",        expectNonEmpty: true, expectMode: "LEXICAL" },

    // Semantic/mood queries — should be SEMANTIC
    { query: "dark psychological thriller",   category: "semantic", expectNonEmpty: true, expectMode: "SEMANTIC" },
    { query: "heartwarming family movie",     category: "semantic", expectNonEmpty: true, expectMode: "SEMANTIC" },
    { query: "intense survival thriller",     category: "semantic", expectNonEmpty: true, expectMode: "SEMANTIC" },

    // Hebrew queries — should be SEMANTIC (word count ≥ 3 or semantic signals)
    { query: "סרט אימה מפחיד",              category: "hebrew", expectNonEmpty: false, expectMode: "SEMANTIC" },
    { query: "קומדיה רומנטית מצחיקה",       category: "hebrew", expectNonEmpty: false, expectMode: "SEMANTIC" },

    // Subscription invariant: provider name in query must NOT affect eligibility
    { query: "documentaries on Netflix",     category: "eligibility", expectNonEmpty: true, expectMode: "SEMANTIC" },

    // Honest empty state
    { query: "xyznonexistentquery12345",     category: "empty-state", expectNonEmpty: false, expectMode: "LEXICAL" },
  ];

  const results: BenchResult[] = [];

  for (const t of tests) {
    process.stdout.write(`  Testing: "${t.query}" ... `);
    const r = await runQuery(db, providerIds, t.query, t.category, t.expectExactMatch);
    results.push(r);
    process.stdout.write(`${r.latencyMs}ms\n`);
    // Small delay between semantic queries to be polite to OpenAI
    if (r.searchMode === "SEMANTIC") {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  // ── Report ─────────────────────────────────────────────────────────────────

  console.log("\n── Results ──────────────────────────────────────────────────");
  console.log(
    "Query".padEnd(40),
    "Mode".padEnd(9),
    "Results".padEnd(9),
    "Latency".padEnd(9),
    "Top Result",
  );
  console.log("─".repeat(100));

  for (const r of results) {
    const statusIcon = r.error ? "✗" : r.allEligible ? "✓" : "⚠";
    const mode = r.degraded ? `${r.searchMode}*` : r.searchMode;
    console.log(
      `${statusIcon} ${r.query.slice(0, 38).padEnd(38)}`,
      mode.padEnd(9),
      String(r.resultCount).padEnd(9),
      `${r.latencyMs}ms`.padEnd(9),
      r.topTitle?.slice(0, 40) ?? "(empty)",
    );
  }

  // ── Checks ─────────────────────────────────────────────────────────────────

  console.log("\n── Correctness checks ───────────────────────────────────────");
  const failures: string[] = [];

  for (const { query, expectExactMatch, expectNonEmpty, expectMode } of tests) {
    const r = results.find((x) => x.query === query)!;

    if (r.error) {
      failures.push(`"${query}": ERROR — ${r.error}`);
      continue;
    }

    // Eligibility invariant (hard requirement)
    if (!r.allEligible) {
      failures.push(`"${query}": ELIGIBILITY VIOLATION — ${r.eligibilityViolations.join(", ")}`);
    }

    // Exact match check
    if (expectExactMatch && !r.topTitleIsExactMatch) {
      failures.push(`"${query}": expected "${expectExactMatch}" at rank 1, got "${r.topTitle}"`);
    }

    // Non-empty check
    if (expectNonEmpty && r.resultCount === 0) {
      failures.push(`"${query}": expected results but got 0`);
    }

    // Mode check
    if (expectMode && r.searchMode !== expectMode && !r.degraded) {
      failures.push(`"${query}": expected mode=${expectMode}, got ${r.searchMode}`);
    }

    // Degraded flag check
    if (r.degraded) {
      failures.push(`"${query}": DEGRADED (semantic fell back to lexical) — check OPENAI_API_KEY / OPENAI_TERMS_ACCEPTED`);
    }
  }

  // ── Latency summary (ESTIMATE) ─────────────────────────────────────────────

  console.log("\n── Latency summary (ESTIMATE — includes network RTT to Supabase) ──");
  const lexical = results.filter((r) => r.searchMode === "LEXICAL" && !r.error);
  const semantic = results.filter((r) => r.searchMode === "SEMANTIC" && !r.error);

  const avg = (arr: number[]) =>
    arr.length ? Math.round(arr.reduce((s, x) => s + x, 0) / arr.length) : 0;
  const max = (arr: number[]) => (arr.length ? Math.max(...arr) : 0);

  if (lexical.length > 0) {
    const lms = lexical.map((r) => r.latencyMs);
    console.log(`  Lexical  avg=${avg(lms)}ms  max=${max(lms)}ms  (n=${lms.length})`);
  }
  if (semantic.length > 0) {
    const sms = semantic.map((r) => r.latencyMs);
    console.log(`  Semantic avg=${avg(sms)}ms  max=${max(sms)}ms  (n=${sms.length})`);
    console.log(`  (Semantic includes OpenAI embedding call + pgvector ANN + RRF fusion)`);
  }
  console.log(`  Note: local→Supabase latency adds ~50-150ms not present in production.`);

  // ── Final verdict ──────────────────────────────────────────────────────────

  console.log("\n── Verdict ──────────────────────────────────────────────────");
  if (failures.length === 0) {
    console.log("✓ All checks passed. M4 search is functioning correctly.");
  } else {
    console.log(`✗ ${failures.length} check(s) failed:`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
