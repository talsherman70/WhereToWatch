/**
 * Unit tests for the persistent budget tracker.
 *
 * The DB is fully mocked — no real database connection required.
 * Tests verify:
 * 1. currentBillingMonth returns YYYY-MM format
 * 2. reserveRequest uses MVCC-safe conditional UPDATE and returns true when under limits
 * 3. reserveRequest returns false when the conditional UPDATE returns no rows (limit exceeded)
 * 4. reserveRequest returns false for manual run when manual limit exceeded
 * 5. getMonthlyUsage returns correct counts by run_type (reads from api_budget_counters)
 */

import { describe, it, expect, vi } from "vitest";
import { currentBillingMonth } from "../budget";

// ── currentBillingMonth ───────────────────────────────────────────────────────

describe("currentBillingMonth", () => {
  it("returns YYYY-MM format", () => {
    const month = currentBillingMonth();
    expect(month).toMatch(/^\d{4}-\d{2}$/);
  });

  it("returns the current UTC month", () => {
    const now = new Date();
    const expected = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    expect(currentBillingMonth()).toBe(expected);
  });
});

// ── reserveRequest (mocked DB) ────────────────────────────────────────────────

describe("reserveRequest", () => {
  // The new MVCC-safe implementation calls db.execute 3 times:
  //   1. INSERT INTO api_budget_counters ... ON CONFLICT DO NOTHING
  //   2. UPDATE api_budget_counters SET count = count + 1 WHERE ... RETURNING count
  //   3. INSERT INTO api_request_log (audit trail) — only when UPDATE succeeded
  //
  // We test: when UPDATE returns a row → true; when UPDATE returns no rows → false.

  it("returns true when the conditional UPDATE returns a row (budget available)", async () => {
    const { reserveRequest } = await import("../budget");
    const mockDb = {
      // Call 1: INSERT ... ON CONFLICT DO NOTHING → [] (no return)
      // Call 2: UPDATE ... RETURNING count → [{ count: 1 }] (success)
      // Call 3: INSERT audit log → []
      execute: vi
        .fn()
        .mockResolvedValueOnce([])         // INSERT counter (step 1)
        .mockResolvedValueOnce([{ count: 1 }]) // UPDATE (step 2) — succeeds
        .mockResolvedValueOnce([]),        // INSERT audit log (step 3)
    };
    const result = await reserveRequest(
      mockDb as never,
      "job-uuid",
      "movie_of_the_night",
      "auto",
      "2026-11",
    );
    expect(result).toBe(true);
    expect(mockDb.execute).toHaveBeenCalledTimes(3);
  });

  it("returns false when the conditional UPDATE returns no rows (limit exceeded)", async () => {
    const { reserveRequest } = await import("../budget");
    const mockDb = {
      // Call 1: INSERT ... ON CONFLICT DO NOTHING
      // Call 2: UPDATE returns [] (count >= limit or total >= totalLimit)
      execute: vi
        .fn()
        .mockResolvedValueOnce([])  // INSERT counter (step 1)
        .mockResolvedValueOnce([]), // UPDATE (step 2) — budget exhausted
    };
    const result = await reserveRequest(
      mockDb as never,
      null,
      "movie_of_the_night",
      "auto",
      "2026-11",
    );
    expect(result).toBe(false);
    // No audit log insert when budget is exhausted
    expect(mockDb.execute).toHaveBeenCalledTimes(2);
  });

  it("returns false for manual run when manual limit exceeded", async () => {
    const { reserveRequest } = await import("../budget");
    const mockDb = {
      execute: vi
        .fn()
        .mockResolvedValueOnce([])  // INSERT counter
        .mockResolvedValueOnce([]), // UPDATE → exhausted
    };
    const result = await reserveRequest(
      mockDb as never,
      null,
      "movie_of_the_night",
      "manual",
      "2026-11",
    );
    expect(result).toBe(false);
  });
});

// ── getMonthlyUsage ───────────────────────────────────────────────────────────

describe("getMonthlyUsage", () => {
  // getMonthlyUsage now reads from api_budget_counters which returns rows of
  // the form { run_type: string, count: string | number }.

  it("returns zero counts when no rows match", async () => {
    const { getMonthlyUsage } = await import("../budget");
    const mockDb = {
      execute: vi.fn().mockResolvedValue([]),
    };
    const usage = await getMonthlyUsage(mockDb as never, "movie_of_the_night", "2026-11");
    expect(usage.auto).toBe(0);
    expect(usage.manual).toBe(0);
    expect(usage.total).toBe(0);
  });

  it("parses string counts returned by PostgreSQL", async () => {
    const { getMonthlyUsage } = await import("../budget");
    const mockDb = {
      execute: vi.fn().mockResolvedValue([
        { run_type: "auto", count: "750" },
        { run_type: "manual", count: "50" },
      ]),
    };
    const usage = await getMonthlyUsage(mockDb as never, "movie_of_the_night", "2026-11");
    expect(usage.auto).toBe(750);
    expect(usage.manual).toBe(50);
    expect(usage.total).toBe(800);
  });

  it("handles missing row gracefully", async () => {
    const { getMonthlyUsage } = await import("../budget");
    const mockDb = {
      execute: vi.fn().mockResolvedValue([]),
    };
    const usage = await getMonthlyUsage(mockDb as never, "movie_of_the_night", "2026-11");
    expect(usage.auto).toBe(0);
    expect(usage.manual).toBe(0);
    expect(usage.total).toBe(0);
  });
});
