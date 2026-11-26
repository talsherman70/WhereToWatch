/**
 * Persistent monthly API budget tracker.
 *
 * All MOTN API requests — whether from the automated refresh cron or manual
 * scripts — are accounted against a shared monthly quota in PostgreSQL.
 *
 * Key design:
 * - reserveRequest() inserts a log row BEFORE the HTTP call. If the process
 *   crashes after the insert but before the call, we over-count by at most one
 *   request. This is intentional: it is safer to over-count than to under-count.
 * - The INSERT uses a subquery to atomically enforce both the per-type limit and
 *   the total monthly limit. If either limit is exceeded, no row is inserted and
 *   the method returns false.
 * - billing_month is the UTC calendar month (YYYY-MM). Actual MOTN billing reset
 *   date is unverified — this is a conservative approximation. Verify with MOTN
 *   support before the first paid billing cycle.
 *
 * Monthly limits (configurable via env vars):
 *   MOTN_MONTHLY_AUTO_LIMIT   — requests reserved for the automated cron (default 800)
 *   MOTN_MONTHLY_MANUAL_LIMIT — requests reserved for manual scripts   (default 200)
 *   Total enforced: auto_limit + manual_limit (default 1000)
 */

import { sql } from "drizzle-orm";
import type { Db } from "../../lib/db";

// ── Constants ────────────────────────────────────────────────────────────────

export const DEFAULT_AUTO_MONTHLY_LIMIT = 800;
export const DEFAULT_MANUAL_MONTHLY_LIMIT = 200;

export type RunType = "auto" | "manual";

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Returns the current UTC billing month as "YYYY-MM".
 * Used as the grouping key for monthly quota enforcement.
 * NOTE: Assumes MOTN billing resets on the 1st of each calendar month (UTC).
 * Verify with MOTN before relying on this in production.
 */
export function currentBillingMonth(): string {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function getMonthlyLimit(runType: RunType): number {
  if (runType === "auto") {
    const v = Number(process.env.MOTN_MONTHLY_AUTO_LIMIT ?? String(DEFAULT_AUTO_MONTHLY_LIMIT));
    return isNaN(v) || v <= 0 ? DEFAULT_AUTO_MONTHLY_LIMIT : v;
  }
  const v = Number(process.env.MOTN_MONTHLY_MANUAL_LIMIT ?? String(DEFAULT_MANUAL_MONTHLY_LIMIT));
  return isNaN(v) || v <= 0 ? DEFAULT_MANUAL_MONTHLY_LIMIT : v;
}

function getTotalMonthlyLimit(): number {
  return (
    getMonthlyLimit("auto") + getMonthlyLimit("manual")
  );
}

// ── Usage queries ─────────────────────────────────────────────────────────────

export interface MonthlyUsage {
  auto: number;
  manual: number;
  total: number;
}

/**
 * Returns the number of API requests already consumed this billing month,
 * broken down by run type.
 */
export async function getMonthlyUsage(
  db: Db,
  source: string,
  billingMonth: string,
): Promise<MonthlyUsage> {
  const result = await db.execute<{ run_type: string; count: string }>(sql`
    SELECT run_type, count
    FROM api_budget_counters
    WHERE source        = ${source}
      AND billing_month = ${billingMonth}
  `);
  let auto = 0;
  let manual = 0;
  for (const row of result) {
    const c = parseInt(String(row.count), 10);
    if (row.run_type === "auto") auto += c;
    else if (row.run_type === "manual") manual += c;
  }
  return { auto, manual, total: auto + manual };
}

// ── Reservation ───────────────────────────────────────────────────────────────

/**
 * Atomically reserve one API request against the monthly budget.
 *
 * Uses an MVCC-safe two-step approach:
 *   1. INSERT INTO api_budget_counters ... ON CONFLICT DO NOTHING (ensure row exists)
 *   2. UPDATE api_budget_counters SET count = count + 1 WHERE count < typeLimit
 *      AND total < totalLimit RETURNING count
 *
 * If the UPDATE returns 1 row, the reservation succeeded. Also inserts an audit
 * row into api_request_log for historical tracking.
 *
 * Returns true if the reservation succeeded (caller may proceed with the HTTP
 * call). Returns false if the budget is exhausted (caller must not make the
 * HTTP call and should stop the current run).
 *
 * @param db          Drizzle DB instance (transaction pooler is fine — single statement)
 * @param jobId       Current ingestion job UUID (may be null for ad-hoc calls)
 * @param source      Availability source identifier (e.g. "movie_of_the_night")
 * @param runType     "auto" (cron) or "manual" (developer script)
 * @param billingMonth YYYY-MM (UTC); usually currentBillingMonth()
 */
export async function reserveRequest(
  db: Db,
  jobId: string | null,
  source: string,
  runType: RunType,
  billingMonth: string,
): Promise<boolean> {
  const typeLimit  = getMonthlyLimit(runType);
  const totalLimit = getTotalMonthlyLimit();

  // Step 1: ensure counter row exists for this (source, runType, billingMonth)
  await db.execute(sql`
    INSERT INTO api_budget_counters (source, run_type, billing_month, count)
    VALUES (${source}, ${runType}, ${billingMonth}, 0)
    ON CONFLICT (source, run_type, billing_month) DO NOTHING
  `);

  // Step 2: atomic conditional increment — succeeds only if both limits allow it
  const result = await db.execute<{ count: number }>(sql`
    UPDATE api_budget_counters
    SET    count = count + 1
    WHERE  source        = ${source}
      AND  run_type      = ${runType}
      AND  billing_month = ${billingMonth}
      AND  count < ${typeLimit}
      AND  (
        SELECT COALESCE(SUM(c.count), 0)
        FROM   api_budget_counters c
        WHERE  c.source        = ${source}
          AND  c.billing_month = ${billingMonth}
      ) < ${totalLimit}
    RETURNING count
  `);

  if (result.length === 0) return false;

  // Also insert audit row into api_request_log for historical tracking
  await db.execute(sql`
    INSERT INTO api_request_log (source, run_type, billing_month, job_id)
    VALUES (${source}, ${runType}, ${billingMonth}, ${jobId})
  `);

  return true;
}

/**
 * Convenience wrapper: reserve a request and return a human-readable reason
 * when the budget is exhausted (useful for log messages).
 *
 * Returns null on success, or a string describing which limit was hit.
 */
export async function checkBudgetOrReason(
  db: Db,
  jobId: string | null,
  source: string,
  runType: RunType,
  billingMonth: string,
): Promise<null | string> {
  const allowed = await reserveRequest(db, jobId, source, runType, billingMonth);
  if (allowed) return null;

  // Diagnose which limit was hit for the log message
  const usage = await getMonthlyUsage(db, source, billingMonth);
  const typeLimit  = getMonthlyLimit(runType);
  const totalLimit = getTotalMonthlyLimit();

  if (usage.total >= totalLimit) {
    return `total monthly limit reached (${usage.total}/${totalLimit})`;
  }
  const typeUsed = runType === "auto" ? usage.auto : usage.manual;
  return `${runType} monthly limit reached (${typeUsed}/${typeLimit})`;
}
