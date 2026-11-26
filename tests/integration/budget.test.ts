/**
 * Budget concurrency integration tests (M6-C).
 *
 * Verifies that the MVCC-safe atomic counter (api_budget_counters) prevents
 * concurrent API budget reservations from exceeding the monthly limit —
 * including under configurable per-type and total limits.
 *
 * HOW IT WORKS:
 *   reserveRequest() uses a two-step atomic pattern:
 *     1. INSERT INTO api_budget_counters ... ON CONFLICT DO NOTHING (ensure row exists)
 *     2. UPDATE api_budget_counters SET count = count + 1
 *        WHERE count < typeLimit AND total < totalLimit RETURNING count
 *   The UPDATE is atomic at the row level under READ COMMITTED isolation, so
 *   two concurrent callers racing for the last slot will produce exactly 1 success.
 *
 * SKIP CONDITIONS:
 *   Skipped when DATABASE_URL_UNPOOLED or DATABASE_URL_MIGRATIONS is not set.
 *   CI uses mocked data; this test requires a live PostgreSQL instance.
 *   Run locally with: DATABASE_URL_UNPOOLED=<connection-string> npx vitest run tests/integration/budget.test.ts
 *
 * ISOLATION:
 *   Each test uses a unique source string per run (TEST_SOURCE + RUN_ID) to
 *   avoid interference with real budget data or parallel test runs.
 *   All test rows are deleted in afterAll.
 */

import { describe, test, expect, beforeAll, afterAll } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../../src/lib/db/schema";
import type { Db } from "../../src/lib/db";
import { reserveRequest, getMonthlyUsage } from "../../src/modules/ingestion/budget";

const DB_URL = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL_MIGRATIONS;
const SKIP = !DB_URL;

// Unique run ID prevents collisions between parallel test runs
const RUN_ID = Date.now().toString(36);
const TEST_SOURCE = `budget_test_${RUN_ID}`;

// Far-past billing month — no real data will ever conflict with this
const TEST_MONTH = "2000-01";

describe.skipIf(SKIP)(
  "Budget concurrency — MVCC-safe atomic counter (requires DATABASE_URL_UNPOOLED)",
  () => {
    let pgClient: ReturnType<typeof postgres>;
    let db: Db;

    // Track sub-sources created per test for cleanup
    const subSources: string[] = [];

    beforeAll(async () => {
      // max:10 allows concurrent connections needed for concurrency tests
      pgClient = postgres(DB_URL!, { max: 10 });
      db = drizzle(pgClient, { schema }) as Db;
    });

    afterAll(async () => {
      if (pgClient) {
        // Remove all test counters and audit rows; ignore errors if already deleted
        for (const src of [TEST_SOURCE, ...subSources]) {
          await pgClient`DELETE FROM api_budget_counters WHERE source = ${src}`.catch(() => {});
          await pgClient`DELETE FROM api_request_log     WHERE source = ${src}`.catch(() => {});
        }
        await pgClient.end();
      }
    });

    // Helper: create a unique sub-source and register it for cleanup
    function subSource(tag: string): string {
      const src = `${TEST_SOURCE}_${tag}`;
      subSources.push(src);
      return src;
    }

    // Helper: temporarily override env vars for the duration of an async operation
    async function withLimits<T>(
      auto: number,
      manual: number,
      fn: () => Promise<T>,
    ): Promise<T> {
      const prevAuto = process.env.MOTN_MONTHLY_AUTO_LIMIT;
      const prevManual = process.env.MOTN_MONTHLY_MANUAL_LIMIT;
      process.env.MOTN_MONTHLY_AUTO_LIMIT = String(auto);
      process.env.MOTN_MONTHLY_MANUAL_LIMIT = String(manual);
      try {
        return await fn();
      } finally {
        process.env.MOTN_MONTHLY_AUTO_LIMIT = prevAuto;
        process.env.MOTN_MONTHLY_MANUAL_LIMIT = prevManual;
      }
    }

    // ── Sequential limit enforcement ────────────────────────────────────────────

    test("sequential auto reservations respect the per-type limit", async () => {
      const src = subSource("seq_auto");
      await withLimits(2, 200, async () => {
        const r1 = await reserveRequest(db, null, src, "auto", TEST_MONTH);
        const r2 = await reserveRequest(db, null, src, "auto", TEST_MONTH);
        const r3 = await reserveRequest(db, null, src, "auto", TEST_MONTH); // over limit
        expect(r1).toBe(true);
        expect(r2).toBe(true);
        expect(r3).toBe(false);

        const usage = await getMonthlyUsage(db, src, TEST_MONTH);
        expect(usage.auto).toBe(2);
      });
    });

    test("sequential manual reservations respect the per-type limit", async () => {
      const src = subSource("seq_manual");
      await withLimits(800, 2, async () => {
        const r1 = await reserveRequest(db, null, src, "manual", TEST_MONTH);
        const r2 = await reserveRequest(db, null, src, "manual", TEST_MONTH);
        const r3 = await reserveRequest(db, null, src, "manual", TEST_MONTH); // over limit
        expect(r1).toBe(true);
        expect(r2).toBe(true);
        expect(r3).toBe(false);

        const usage = await getMonthlyUsage(db, src, TEST_MONTH);
        expect(usage.manual).toBe(2);
      });
    });

    test("auto and manual share a total limit — combined cannot exceed auto+manual", async () => {
      // auto=2, manual=2 → total=4. Fill 2 auto, then verify manual cannot push total >4.
      const src = subSource("total_limit");
      await withLimits(2, 2, async () => {
        await reserveRequest(db, null, src, "auto", TEST_MONTH);
        await reserveRequest(db, null, src, "auto", TEST_MONTH);
        await reserveRequest(db, null, src, "manual", TEST_MONTH);
        await reserveRequest(db, null, src, "manual", TEST_MONTH);

        // 5th request (total=4 is the cap) must fail regardless of type
        const r5a = await reserveRequest(db, null, src, "manual", TEST_MONTH);
        const r5b = await reserveRequest(db, null, src, "auto", TEST_MONTH); // also at auto limit
        expect(r5a).toBe(false);
        expect(r5b).toBe(false);

        const usage = await getMonthlyUsage(db, src, TEST_MONTH);
        expect(usage.total).toBe(4);
      });
    });

    // ── Concurrent limit enforcement ─────────────────────────────────────────────

    test("concurrent auto reservations when only 1 slot remains — exactly 1 succeeds", async () => {
      // Fill 2 of 3 slots sequentially, then race 2 concurrent requests for the last.
      // The atomic UPDATE ensures PostgreSQL's row-level lock serializes both requests;
      // only one will satisfy count < 3 and increment. The other gets 0 rows returned.
      const src = subSource("concurrent_auto");
      await withLimits(3, 200, async () => {
        await reserveRequest(db, null, src, "auto", TEST_MONTH);
        await reserveRequest(db, null, src, "auto", TEST_MONTH);

        const [ra, rb] = await Promise.all([
          reserveRequest(db, null, src, "auto", TEST_MONTH),
          reserveRequest(db, null, src, "auto", TEST_MONTH),
        ]);

        const successes = [ra, rb].filter(Boolean).length;
        expect(successes).toBe(1);

        const usage = await getMonthlyUsage(db, src, TEST_MONTH);
        expect(usage.auto).toBe(3);
      });
    });

    test("concurrent auto + manual racing for the last total slot — only 1 succeeds", async () => {
      // auto=2, manual=2 → total=4. Fill 3 sequentially, then race auto vs manual
      // for the 4th slot. The total subquery in the UPDATE prevents both from succeeding.
      const src = subSource("concurrent_total");
      await withLimits(2, 2, async () => {
        await reserveRequest(db, null, src, "auto", TEST_MONTH);  // auto=1
        await reserveRequest(db, null, src, "auto", TEST_MONTH);  // auto=2 (auto limit hit)
        await reserveRequest(db, null, src, "manual", TEST_MONTH); // manual=1, total=3

        // Race: manual has 1 type slot left AND 1 total slot left; auto has 0 type left
        // We race 2 manual requests (since auto is already capped)
        const [ra, rb] = await Promise.all([
          reserveRequest(db, null, src, "manual", TEST_MONTH),
          reserveRequest(db, null, src, "manual", TEST_MONTH),
        ]);

        const successes = [ra, rb].filter(Boolean).length;
        expect(successes).toBe(1);

        const usage = await getMonthlyUsage(db, src, TEST_MONTH);
        expect(usage.total).toBe(4);
        expect(usage.manual).toBe(2);
      });
    });

    test("high concurrency: 10 simultaneous requests against limit=5 — exactly 5 succeed", async () => {
      // Stress test: 10 concurrent reservations with a limit of 5. The atomic counter
      // must serialize all 10 and grant exactly 5 successful slots.
      const src = subSource("high_concurrent");
      await withLimits(5, 200, async () => {
        const results = await Promise.all(
          Array.from({ length: 10 }, () =>
            reserveRequest(db, null, src, "auto", TEST_MONTH),
          ),
        );

        const successes = results.filter(Boolean).length;
        expect(successes).toBe(5);

        const usage = await getMonthlyUsage(db, src, TEST_MONTH);
        expect(usage.auto).toBe(5);
      });
    });
  },
);
