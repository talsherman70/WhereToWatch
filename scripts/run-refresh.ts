/**
 * Incremental refresh script.
 *
 * Fetches change events from Movie of the Night /changes endpoint and
 * updates availability observations without re-enumerating the full catalog.
 *
 * Requirements:
 *   MOTN_API_KEY       — Movie of the Night API key
 *   DATABASE_URL       — Supabase transaction pooler connection string
 *   MOTN_REFRESH_SINCE — (optional) Unix timestamp (seconds) to fetch changes from.
 *                        Defaults to 25 hours ago.
 *   MOTN_BUDGET_USED   — (optional) requests already consumed this month (default 0)
 *   MOTN_BUDGET_LIMIT  — (optional) hard request ceiling (default 700)
 *
 * Run with:
 *   npx tsx --env-file .env.local scripts/run-refresh.ts
 *
 * Idempotent per day — re-running on the same day skips already-completed providers.
 */

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { MOTN_ADAPTER_CONFIG } from "../src/config/providers";
import { MovieOfTheNightAdapter } from "../src/modules/availability/motn-adapter";
import { buildProviderIdMap } from "../src/modules/catalog/upsert";
import {
  runIncrementalRefresh,
} from "../src/modules/ingestion/refresh";
import {
  BudgetTracker,
  DEFAULT_REQUEST_BUDGET,
} from "../src/modules/ingestion/worker";

async function main() {
  // ── 1. Env validation ────────────────────────────────────────────────────

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("DATABASE_URL is not set");

  const apiKey = process.env.MOTN_API_KEY;
  if (!apiKey) throw new Error("MOTN_API_KEY is not set");

  const budgetUsed = Number(process.env.MOTN_BUDGET_USED ?? "0");
  const budgetLimit = Number(process.env.MOTN_BUDGET_LIMIT ?? String(DEFAULT_REQUEST_BUDGET));
  const sinceRaw = process.env.MOTN_REFRESH_SINCE;
  const since = sinceRaw ? Number(sinceRaw) : undefined;

  if (isNaN(budgetUsed) || budgetUsed < 0) {
    throw new Error(`MOTN_BUDGET_USED must be a non-negative integer`);
  }
  if (isNaN(budgetLimit) || budgetLimit <= 0) {
    throw new Error(`MOTN_BUDGET_LIMIT must be a positive integer`);
  }

  const sinceDate = since
    ? new Date(since * 1000).toISOString()
    : new Date(Date.now() - 25 * 3600 * 1000).toISOString();

  console.log(`\n=== Streaming Discovery — Incremental Refresh ===`);
  console.log(`Since:   ${sinceDate}`);
  console.log(`Budget:  ${budgetUsed} used / ${budgetLimit} limit\n`);

  // ── 2. DB connection ────────────────────────────────────────────────────

  const client = postgres(dbUrl, { prepare: false, max: 3 });
  const db = drizzle(client);

  // ── 3. Build adapter and provider map ───────────────────────────────────

  const adapter = new MovieOfTheNightAdapter({
    ...MOTN_ADAPTER_CONFIG,
    options: { apiKey },
  });

  const providerIdMap = await buildProviderIdMap(db);
  console.log(`Provider ID map: ${providerIdMap.size} active providers\n`);

  // ── 4. Run refresh ──────────────────────────────────────────────────────

  const budget = new BudgetTracker(budgetUsed, budgetLimit);
  const startTime = Date.now();

  const result = await runIncrementalRefresh(db, adapter, providerIdMap, budget, since);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  // ── 5. Report ────────────────────────────────────────────────────────────

  console.log(`\n=== Refresh Complete (${elapsed}s) ===`);
  console.log(`Total API requests: ${result.totalRequests} / ${budgetLimit}`);
  console.log(`Remaining quota:    ${budgetLimit - result.totalRequests}\n`);

  console.log("Per-provider results:");
  for (const r of result.results) {
    console.log(
      `  ${r.slug.padEnd(10)} ${r.status.padEnd(18)} ` +
        `changes=${r.changesProcessed} updated=${r.titlesUpdated} ` +
        `removed=${r.titlesMarkedUnavailable} skipped=${r.titlesSkipped}`,
    );
  }

  if (result.budgetExhausted) {
    console.log(`\n⚠  Budget exhausted at ${result.totalRequests} requests.`);
  } else {
    console.log("\n✓ Refresh completed successfully.");
  }

  await client.end();
  process.exit(result.budgetExhausted ? 2 : 0);
}

main().catch((err) => {
  console.error("\nRefresh failed:", err);
  process.exit(1);
});
