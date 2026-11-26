/**
 * Incremental availability refresh script (M6-C).
 *
 * Runs the incremental refresh for all V1 providers, enforces the shared
 * monthly API budget, and retries orphaned account-deletion tombstones.
 *
 * Requirements:
 *   DATABASE_URL           — Supabase transaction pooler (refresh + budget)
 *   DATABASE_URL_UNPOOLED  — Direct/session-pooler connection (advisory lock)
 *   MOTN_API_KEY           — Movie of the Night API key
 *   SUPABASE_SERVICE_ROLE_KEY — Required for retryOrphanedDeletions
 *
 * Optional:
 *   MOTN_MONTHLY_AUTO_LIMIT   — Monthly auto-budget ceiling (default 800)
 *   MOTN_MONTHLY_MANUAL_LIMIT — Monthly manual-budget ceiling (default 200)
 *   AVAILABILITY_REFRESH_TTL_DAYS — TTL for availability observations (default 14)
 *   RUN_TYPE                  — "auto" (default) | "manual"
 *
 * Exit codes:
 *   0 — All providers completed or skipped (idempotent); orphan cleanup ran.
 *   1 — At least one provider FAILED, or unhandled crash.
 *   2 — Monthly budget exhausted (not a crash; expected near month-end).
 *   3 — Provider watermark is too old (> 31 days); full re-ingest required.
 *
 * Advisory lock: uses pg_try_advisory_lock on DATABASE_URL_UNPOOLED (session-
 * scoped connection). A concurrent run (e.g. manual + cron overlap) exits 0
 * with a log message rather than 1 — overlap is not an error.
 *
 * Idempotent per day: re-running on the same calendar day skips already-
 * completed providers. Safe to call multiple times.
 */

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { MOTN_ADAPTER_CONFIG } from "../src/config/providers";
import { MovieOfTheNightAdapter } from "../src/modules/availability/motn-adapter";
import { buildProviderIdMap } from "../src/modules/catalog/upsert";
import { runIncrementalRefresh, runStalenessSweep } from "../src/modules/ingestion/refresh";
import { getMonthlyUsage, currentBillingMonth, type RunType } from "../src/modules/ingestion/budget";
import { retryOrphanedDeletions } from "../src/modules/profiles/cleanup";

// ── Advisory lock ──────────────────────────────────────────────────────────
// pg_try_advisory_lock uses a session-scoped lock that is automatically
// released when the connection closes. We use DATABASE_URL_UNPOOLED (direct /
// session-pooler) because transaction-pooler connections do not maintain
// session state between statements, so advisory locks would not work.
const ADVISORY_LOCK_KEY = 7_438_291_056; // arbitrary constant for this job type

async function tryAcquireAdvisoryLock(lockClient: ReturnType<typeof postgres>): Promise<boolean> {
  const result = await lockClient`SELECT pg_try_advisory_lock(${ADVISORY_LOCK_KEY}) AS acquired`;
  return (result[0] as { acquired: boolean }).acquired;
}

// ── Main ──────────────────────────────────────────────────────────────────

async function main() {
  // ── 1. Env validation ──────────────────────────────────────────────────

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("DATABASE_URL is not set");

  const lockDbUrl = process.env.DATABASE_URL_UNPOOLED;
  if (!lockDbUrl) throw new Error("DATABASE_URL_UNPOOLED is not set (required for advisory lock)");

  const apiKey = process.env.MOTN_API_KEY;
  if (!apiKey) throw new Error("MOTN_API_KEY is not set");

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set (required for orphan cleanup)");
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL is not set (required by createSupabaseAdminClient for orphan cleanup)",
    );
  }

  const runType: RunType = process.env.RUN_TYPE === "manual" ? "manual" : "auto";
  const billingMonth = currentBillingMonth();

  console.log(`\n=== Streaming Discovery — Incremental Refresh ===`);
  console.log(`Run type:      ${runType}`);
  console.log(`Billing month: ${billingMonth}`);
  console.log(`NOTE: MOTN billing reset date is unverified. Using UTC calendar month.`);
  console.log(`      Verify with MOTN before relying on this in production.\n`);

  // ── 2. Connections ─────────────────────────────────────────────────────

  // Session-scoped connection for advisory lock
  const lockClient = postgres(lockDbUrl, { max: 1 });

  // Transaction-pooler connection for all DB operations
  const pooledClient = postgres(dbUrl, { prepare: false, max: 3 });
  const db = drizzle(pooledClient);

  // ── 3. Advisory lock ───────────────────────────────────────────────────

  const lockAcquired = await tryAcquireAdvisoryLock(lockClient);
  if (!lockAcquired) {
    console.log("Another refresh process is already running (advisory lock held). Exiting.");
    await lockClient.end();
    await pooledClient.end();
    process.exit(0);
  }
  console.log("Advisory lock acquired.\n");

  // ── 4. Monthly budget check ────────────────────────────────────────────

  const usage = await getMonthlyUsage(db, "movie_of_the_night", billingMonth);
  const autoLimit = Number(process.env.MOTN_MONTHLY_AUTO_LIMIT ?? "800");
  const manualLimit = Number(process.env.MOTN_MONTHLY_MANUAL_LIMIT ?? "200");
  const typeLimit = runType === "auto" ? autoLimit : manualLimit;
  const totalLimit = autoLimit + manualLimit;

  console.log(`Monthly budget (${billingMonth}):`);
  console.log(`  Auto:   ${usage.auto} / ${autoLimit}`);
  console.log(`  Manual: ${usage.manual} / ${manualLimit}`);
  console.log(`  Total:  ${usage.total} / ${totalLimit}\n`);

  const typeUsed = runType === "auto" ? usage.auto : usage.manual;
  if (typeUsed >= typeLimit || usage.total >= totalLimit) {
    console.log(
      `Monthly budget exhausted for run_type=${runType}. ` +
        `No requests will be made. Exiting with code 2.`,
    );
    // Still run orphan cleanup — independent of budget
    await runCleanup(db);
    await lockClient.end();
    await pooledClient.end();
    process.exit(2);
  }

  // ── 5. Build adapter and provider map ─────────────────────────────────

  const adapter = new MovieOfTheNightAdapter({
    ...MOTN_ADAPTER_CONFIG,
    options: { apiKey },
  });

  const providerIdMap = await buildProviderIdMap(db);
  console.log(`Provider ID map: ${providerIdMap.size} active providers\n`);

  // ── 6. Staleness sweep ─────────────────────────────────────────────────

  await runStalenessSweep(db, console.log);

  // ── 7. Run refresh ─────────────────────────────────────────────────────

  const startTime = Date.now();

  const result = await runIncrementalRefresh(
    db,
    adapter,
    providerIdMap,
    runType,
    billingMonth,
  );

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  // ── 8. Report ──────────────────────────────────────────────────────────

  console.log(`\n=== Refresh Complete (${elapsed}s) ===`);
  console.log(`Requests this run: ${result.totalRequestsThisRun}\n`);

  console.log("Per-provider results:");
  for (const r of result.results) {
    console.log(
      `  ${r.slug.padEnd(10)} ${r.status.padEnd(18)} ` +
        `changes=${r.changesProcessed} updated=${r.titlesUpdated} ` +
        `removed=${r.titlesMarkedUnavailable} new=${r.newTitlesIngested} ` +
        `skipped=${r.titlesSkipped}`,
    );
  }

  // ── 9. Orphan cleanup (runs regardless of refresh outcome) ─────────────

  await runCleanup(db);

  // ── 10. Determine exit code ────────────────────────────────────────────

  await lockClient.end();
  await pooledClient.end();

  if (result.stalWatermark) {
    console.log(
      "\n⚠  One or more provider watermarks are too old for change-feed recovery.",
    );
    console.log("   Run a full catalog re-ingest before the next refresh.");
    process.exit(3);
  }

  if (result.budgetExhausted) {
    console.log(`\n⚠  Monthly budget exhausted after ${result.totalRequestsThisRun} requests.`);
    process.exit(2);
  }

  const anyFailed = result.results.some((r) => r.status === "failed");
  if (anyFailed) {
    console.log("\n✗ One or more providers failed. See above for details.");
    process.exit(1);
  }

  console.log("\n✓ Refresh completed successfully.");
  process.exit(0);
}

async function runCleanup(db: ReturnType<typeof drizzle>): Promise<void> {
  console.log("\n--- Orphan deletion cleanup ---");
  try {
    const cleanupResults = await retryOrphanedDeletions(db);
    if (cleanupResults.length === 0) {
      console.log("No orphaned tombstones found.");
    } else {
      for (const r of cleanupResults) {
        // Log outcome without exposing userId (privacy)
        const status = r.tombstoneRemoved
          ? "resolved"
          : r.error
            ? `failed: ${r.error.slice(0, 80)}`
            : "auth_deleted_pending_tombstone_removal";
        console.log(`  Orphan cleanup: ${status}`);
      }
    }
  } catch (err) {
    // Cleanup failure must not mask refresh outcome — log and continue
    console.error("  Orphan cleanup threw unexpectedly:", String(err));
  }
}

main().catch((err) => {
  console.error("\nRefresh script failed:", err);
  process.exit(1);
});
