/**
 * Initial catalog ingestion script.
 *
 * Ingests all subscription-eligible titles for the four V1 providers
 * (Netflix, Prime Video, Apple TV+, Max) in Israel from Movie of the Night.
 *
 * Requirements:
 *   MOTN_API_KEY       — Movie of the Night API key
 *   DATABASE_URL       — Supabase transaction pooler connection string
 *   MOTN_BUDGET_USED   — (optional) requests already consumed this month (default 0)
 *   MOTN_BUDGET_LIMIT  — (optional) hard request ceiling (default 700)
 *
 * Run with:
 *   npx tsx --env-file .env.local scripts/run-ingestion.ts
 *
 * Re-running resumes from the last checkpoint automatically.
 * Budget enforcement stops the run before the limit and saves the cursor.
 */

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { providers } from "../src/lib/db/schema";
import { MOTN_ADAPTER_CONFIG, V1_PROVIDER_SLUGS } from "../src/config/providers";
import { MovieOfTheNightAdapter } from "../src/modules/availability/motn-adapter";
import { buildProviderIdMap } from "../src/modules/catalog/upsert";
import {
  runCatalogIngest,
  BudgetTracker,
  DEFAULT_REQUEST_BUDGET,
} from "../src/modules/ingestion/worker";
import { reserveRequest, currentBillingMonth } from "../src/modules/ingestion/budget";

async function main() {
  // ── 1. Env validation ────────────────────────────────────────────────────

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("DATABASE_URL is not set");

  const apiKey = process.env.MOTN_API_KEY;
  if (!apiKey) throw new Error("MOTN_API_KEY is not set");

  const budgetUsed = Number(process.env.MOTN_BUDGET_USED ?? "0");
  const budgetLimit = Number(process.env.MOTN_BUDGET_LIMIT ?? String(DEFAULT_REQUEST_BUDGET));

  if (isNaN(budgetUsed) || budgetUsed < 0) {
    throw new Error(`MOTN_BUDGET_USED must be a non-negative integer (got: ${process.env.MOTN_BUDGET_USED})`);
  }
  if (isNaN(budgetLimit) || budgetLimit <= 0) {
    throw new Error(`MOTN_BUDGET_LIMIT must be a positive integer (got: ${process.env.MOTN_BUDGET_LIMIT})`);
  }

  console.log(`\n=== Streaming Discovery — Catalog Ingestion ===`);
  console.log(`Budget: ${budgetUsed} already used / ${budgetLimit} limit (${budgetLimit - budgetUsed} remaining)\n`);

  // ── 2. DB connection ────────────────────────────────────────────────────

  const client = postgres(dbUrl, { prepare: false, max: 10 });
  const db = drizzle(client);

  // ── 3. Verify provider records ──────────────────────────────────────────

  console.log("Verifying provider records...");
  const providerRows = await db
    .select({ id: providers.id, slug: providers.slug, displayName: providers.displayName, active: providers.active })
    .from(providers)
    .where(eq(providers.active, true));

  const providersBySlug = new Map(providerRows.map((r) => [r.slug, r]));

  for (const slug of V1_PROVIDER_SLUGS) {
    const row = providersBySlug.get(slug);
    if (!row) {
      throw new Error(
        `Provider "${slug}" not found in DB. Run: npx tsx --env-file .env.local scripts/seed-providers.ts`,
      );
    }
    console.log(`  ✓ ${row.slug.padEnd(10)} ${row.displayName} (${row.id})`);
  }
  console.log();

  // ── 4. Build adapter and provider map ───────────────────────────────────

  const adapter = new MovieOfTheNightAdapter({
    ...MOTN_ADAPTER_CONFIG,
    options: { apiKey },
  });

  const providerIdMap = await buildProviderIdMap(db);
  console.log(`Provider ID map: ${providerIdMap.size} active providers\n`);

  // ── 5. Run ingestion ────────────────────────────────────────────────────

  const budget = new BudgetTracker(budgetUsed, budgetLimit);
  budget.asyncConsume = () => reserveRequest(db, null, "movie_of_the_night", "manual", currentBillingMonth());
  const startTime = Date.now();

  const result = await runCatalogIngest(db, adapter, providerIdMap, budget);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  // ── 6. Report ────────────────────────────────────────────────────────────

  console.log(`\n=== Ingestion Complete (${elapsed}s) ===`);
  console.log(`Total API requests: ${result.totalRequests} / ${budgetLimit}`);
  console.log(`Remaining quota:    ${budgetLimit - result.totalRequests}\n`);

  console.log("Per-provider results:");
  console.log(
    "  Provider".padEnd(12) +
      "Status".padEnd(18) +
      "Discovered".padEnd(12) +
      "Ingested".padEnd(12) +
      "Skipped".padEnd(10) +
      "Failed",
  );
  console.log("  " + "-".repeat(72));

  for (const r of result.results) {
    console.log(
      `  ${r.slug.padEnd(10)} ${r.status.padEnd(18)} ${String(r.discovered).padEnd(12)} ${String(r.ingested).padEnd(12)} ${String(r.skipped).padEnd(10)} ${r.failed}`,
    );
  }

  if (result.budgetExhausted) {
    console.log(
      `\n⚠  Budget exhausted at ${result.totalRequests} requests. ` +
        `Checkpoints saved — re-run to continue from last page.`,
    );
  } else {
    console.log("\n✓ All providers completed successfully.");
  }

  await client.end();
  process.exit(result.budgetExhausted ? 2 : 0);
}

main().catch((err) => {
  console.error("\nIngestion failed:", err);
  process.exit(1);
});
