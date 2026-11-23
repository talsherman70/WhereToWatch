import { describe, it, expect } from "vitest";
import {
  BudgetTracker,
  BudgetExhaustedError,
  parseIngestCursor,
  serializeIngestCursor,
} from "../worker";
import type { IngestCursor } from "../worker";

// ── BudgetTracker ──────────────────────────────────────────────────────────

describe("BudgetTracker", () => {
  it("initialises with correct used count and remaining", () => {
    const bt = new BudgetTracker(50, 700);
    expect(bt.used).toBe(50);
    expect(bt.remaining).toBe(650);
  });

  it("canRequest returns true before limit", () => {
    const bt = new BudgetTracker(0, 5);
    expect(bt.canRequest()).toBe(true);
  });

  it("canRequest returns false at exactly the limit", () => {
    const bt = new BudgetTracker(5, 5);
    expect(bt.canRequest()).toBe(false);
  });

  it("canRequest returns false when over limit (defensive)", () => {
    const bt = new BudgetTracker(10, 5);
    expect(bt.canRequest()).toBe(false);
  });

  it("recordRequest increments used and decrements remaining", () => {
    const bt = new BudgetTracker(0, 10);
    bt.recordRequest();
    bt.recordRequest();
    expect(bt.used).toBe(2);
    expect(bt.remaining).toBe(8);
  });

  it("remaining is clamped to 0 when over limit", () => {
    const bt = new BudgetTracker(10, 5);
    expect(bt.remaining).toBe(0);
  });

  it("canRequest transitions to false exactly when limit is reached", () => {
    const bt = new BudgetTracker(0, 2);
    expect(bt.canRequest()).toBe(true);
    bt.recordRequest();
    expect(bt.canRequest()).toBe(true);
    bt.recordRequest();
    expect(bt.canRequest()).toBe(false);
  });

  it("BudgetExhaustedError carries used and limit fields", () => {
    const err = new BudgetExhaustedError(700, 700);
    expect(err.used).toBe(700);
    expect(err.limit).toBe(700);
    expect(err.name).toBe("BudgetExhaustedError");
    expect(err.message).toContain("700/700");
  });
});

// ── parseIngestCursor ──────────────────────────────────────────────────────

describe("parseIngestCursor", () => {
  it("returns default MOVIE/null cursor for null input", () => {
    const c = parseIngestCursor(null);
    expect(c.phase).toBe("MOVIE");
    expect(c.pageCursor).toBeNull();
  });

  it("returns default cursor for undefined input", () => {
    const c = parseIngestCursor(undefined);
    expect(c.phase).toBe("MOVIE");
  });

  it("returns default cursor for empty string", () => {
    const c = parseIngestCursor("");
    expect(c.phase).toBe("MOVIE");
  });

  it("parses a MOVIE cursor correctly", () => {
    const c = parseIngestCursor(JSON.stringify({ phase: "MOVIE", pageCursor: null }));
    expect(c.phase).toBe("MOVIE");
    expect(c.pageCursor).toBeNull();
  });

  it("parses a SERIES cursor with a pageCursor string", () => {
    const c = parseIngestCursor(
      JSON.stringify({ phase: "SERIES", pageCursor: "abc123" }),
    );
    expect(c.phase).toBe("SERIES");
    expect(c.pageCursor).toBe("abc123");
  });

  it("returns default cursor for invalid JSON", () => {
    const c = parseIngestCursor("not-json{{{");
    expect(c.phase).toBe("MOVIE");
    expect(c.pageCursor).toBeNull();
  });

  it("returns default cursor for JSON with an unrecognised phase", () => {
    const c = parseIngestCursor(JSON.stringify({ phase: "UNKNOWN", pageCursor: null }));
    expect(c.phase).toBe("MOVIE");
  });

  it("treats non-string pageCursor as null", () => {
    const c = parseIngestCursor(JSON.stringify({ phase: "SERIES", pageCursor: 42 }));
    expect(c.pageCursor).toBeNull();
  });
});

// ── serializeIngestCursor ──────────────────────────────────────────────────

describe("serializeIngestCursor", () => {
  it("roundtrips a MOVIE/null cursor", () => {
    const cursor: IngestCursor = { phase: "MOVIE", pageCursor: null };
    expect(parseIngestCursor(serializeIngestCursor(cursor))).toEqual(cursor);
  });

  it("roundtrips a SERIES cursor with pageCursor", () => {
    const cursor: IngestCursor = { phase: "SERIES", pageCursor: "tok_xyz" };
    expect(parseIngestCursor(serializeIngestCursor(cursor))).toEqual(cursor);
  });

  it("produces valid JSON", () => {
    const cursor: IngestCursor = { phase: "MOVIE", pageCursor: null };
    expect(() => JSON.parse(serializeIngestCursor(cursor))).not.toThrow();
  });
});
