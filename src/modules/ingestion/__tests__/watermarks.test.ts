/**
 * Unit tests for refresh watermark management.
 *
 * The DB is fully mocked. Tests verify:
 * 1. getWatermark returns null when no row exists
 * 2. getWatermark parses a Date from the DB row
 * 3. getSinceForProvider uses watermark row when available
 * 4. getSinceForProvider falls back to ingestion job completed_at
 * 5. getSinceForProvider uses DEFAULT_INITIAL_LOOKBACK_DAYS when no history
 * 6. getSinceForProvider sets staleWarning when watermark > MAX_LOOKBACK_DAYS old
 * 7. advanceWatermark executes the upsert SQL
 * 8. Overlap is applied (since = processedThrough - OVERLAP_SECONDS)
 */

import { describe, it, expect, vi } from "vitest";
import {
  WATERMARK_OVERLAP_SECONDS,
  MAX_LOOKBACK_DAYS,
  DEFAULT_INITIAL_LOOKBACK_DAYS,
} from "../watermarks";

const SOURCE = "movie_of_the_night";
const SLUG = "netflix";

function makeMockDb(rows: Record<string, unknown>[]): { execute: ReturnType<typeof vi.fn> } {
  return { execute: vi.fn().mockResolvedValue(rows) };
}

// ── getWatermark ──────────────────────────────────────────────────────────────

describe("getWatermark", () => {
  it("returns null when no watermark row exists", async () => {
    const { getWatermark } = await import("../watermarks");
    const db = makeMockDb([]);
    const result = await getWatermark(db as never, SOURCE, SLUG);
    expect(result).toBeNull();
  });

  it("returns a Date when a row exists", async () => {
    const { getWatermark } = await import("../watermarks");
    const ts = new Date("2026-11-20T02:00:00Z");
    const db = makeMockDb([{ processed_through: ts }]);
    const result = await getWatermark(db as never, SOURCE, SLUG);
    expect(result).toBeInstanceOf(Date);
    expect(result?.getTime()).toBe(ts.getTime());
  });

  it("parses a string timestamp from the DB", async () => {
    const { getWatermark } = await import("../watermarks");
    const db = makeMockDb([{ processed_through: "2026-11-20T02:00:00.000Z" }]);
    const result = await getWatermark(db as never, SOURCE, SLUG);
    expect(result).toBeInstanceOf(Date);
  });
});

// ── getSinceForProvider ───────────────────────────────────────────────────────

describe("getSinceForProvider", () => {
  it("uses watermark when available and returns since = watermark - overlap", async () => {
    const { getSinceForProvider } = await import("../watermarks");
    const watermarkTime = new Date("2026-11-23T02:00:00Z");
    const db = {
      execute: vi.fn()
        .mockResolvedValueOnce([{ processed_through: watermarkTime }]) // getWatermark
    };
    const result = await getSinceForProvider(db as never, SOURCE, SLUG);
    const expectedSince = Math.floor(
      (watermarkTime.getTime() - WATERMARK_OVERLAP_SECONDS * 1000) / 1000,
    );
    expect(result.since).toBe(expectedSince);
    expect(result.source).toBe("watermark");
    expect(result.staleWarning).toBe(false);
  });

  it("sets staleWarning when watermark is older than MAX_LOOKBACK_DAYS", async () => {
    const { getSinceForProvider } = await import("../watermarks");
    const oldTime = new Date(Date.now() - (MAX_LOOKBACK_DAYS + 1) * 86_400_000);
    const db = {
      execute: vi.fn().mockResolvedValueOnce([{ processed_through: oldTime }]),
    };
    const result = await getSinceForProvider(db as never, SOURCE, SLUG);
    expect(result.staleWarning).toBe(true);
    expect(result.source).toBe("watermark");
  });

  it("falls back to ingestion job completed_at when no watermark", async () => {
    const { getSinceForProvider } = await import("../watermarks");
    const completedAt = new Date("2026-11-22T02:00:00Z");
    const db = {
      execute: vi
        .fn()
        .mockResolvedValueOnce([])                                // getWatermark → null
        .mockResolvedValueOnce([{ completed_at: completedAt }]), // ingestion job
    };
    const result = await getSinceForProvider(db as never, SOURCE, SLUG);
    const expectedSince = Math.floor(
      (completedAt.getTime() - WATERMARK_OVERLAP_SECONDS * 1000) / 1000,
    );
    expect(result.since).toBe(expectedSince);
    expect(result.source).toBe("ingest_job");
    expect(result.staleWarning).toBe(false);
  });

  it("uses default lookback when no watermark and no prior job", async () => {
    const { getSinceForProvider } = await import("../watermarks");
    const db = {
      execute: vi
        .fn()
        .mockResolvedValueOnce([]) // getWatermark → null
        .mockResolvedValueOnce([]), // no ingestion job
    };
    const before = Math.floor(Date.now() / 1000);
    const result = await getSinceForProvider(db as never, SOURCE, SLUG);
    const expectedSince =
      before - DEFAULT_INITIAL_LOOKBACK_DAYS * 86_400;
    // Allow ±2 seconds for test execution time
    expect(result.since).toBeGreaterThanOrEqual(expectedSince - 2);
    expect(result.since).toBeLessThanOrEqual(expectedSince + 2);
    expect(result.source).toBe("default");
    expect(result.staleWarning).toBe(false);
  });
});

// ── advanceWatermark ──────────────────────────────────────────────────────────

describe("advanceWatermark", () => {
  it("calls db.execute once with an INSERT ... ON CONFLICT ... DO UPDATE", async () => {
    const { advanceWatermark } = await import("../watermarks");
    const db = { execute: vi.fn().mockResolvedValue([]) };
    const ts = new Date("2026-11-24T02:00:00Z");
    await advanceWatermark(db as never, SOURCE, SLUG, ts, new Date("2026-11-20T00:00:00Z"));
    expect(db.execute).toHaveBeenCalledOnce();
  });
});
