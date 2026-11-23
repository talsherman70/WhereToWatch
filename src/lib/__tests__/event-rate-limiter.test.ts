/**
 * Unit tests for the DB-backed event rate limiter.
 *
 * The DB is mocked — tests verify the allow/block logic and fail-open behavior
 * without requiring a real database connection.
 */

import { describe, test, expect, vi } from "vitest";
import { checkEventRateLimit } from "../event-rate-limiter";
import type { Db } from "../db";

/** Creates a minimal mock DB that returns the given count from execute(). */
function mockDb(returnCount: number, shouldThrow = false): Db {
  return {
    execute: shouldThrow
      ? vi.fn().mockRejectedValue(new Error("DB connection error"))
      : vi.fn()
          // First call: the INSERT ... ON CONFLICT ... RETURNING count
          .mockResolvedValueOnce([{ count: returnCount }])
          // Second call: the best-effort cleanup DELETE (non-blocking, ignored)
          .mockResolvedValue([]),
  } as unknown as Db;
}

describe("checkEventRateLimit", () => {
  test("first call (count=1) is allowed with 59 remaining", async () => {
    const result = await checkEventRateLimit(mockDb(1), "user-1");
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(59);
  });

  test("count=60 is allowed with 0 remaining", async () => {
    const result = await checkEventRateLimit(mockDb(60), "user-1");
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(0);
  });

  test("count=61 is blocked with 0 remaining", async () => {
    const result = await checkEventRateLimit(mockDb(61), "user-1");
    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
  });

  test("count=100 (burst) is blocked", async () => {
    const result = await checkEventRateLimit(mockDb(100), "user-flood");
    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
  });

  test("resetInSeconds is a positive integer", async () => {
    const result = await checkEventRateLimit(mockDb(1), "user-1");
    expect(result.resetInSeconds).toBeGreaterThan(0);
    expect(result.resetInSeconds).toBeLessThanOrEqual(60);
    expect(Number.isInteger(result.resetInSeconds)).toBe(true);
  });

  test("fails open when DB throws — allows the request", async () => {
    const result = await checkEventRateLimit(mockDb(0, true), "user-1");
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBeGreaterThan(0);
  });

  test("calls DB execute for each invocation", async () => {
    const db = mockDb(1);
    await checkEventRateLimit(db, "user-1");
    expect(db.execute).toHaveBeenCalled();
  });
});
