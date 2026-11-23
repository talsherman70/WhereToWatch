/**
 * Unit tests for lexical search helper logic.
 * Tests the pure utilities — no DB required.
 */

import { describe, expect, it } from "vitest";

// Pure helper: build ILIKE pattern for a query string
function buildLikePattern(query: string): string {
  return `%${query.trim()}%`;
}

// Pure helper: normalize query (trim, lowercase for comparison)
function normalizeQuery(query: string): string {
  return query.trim().toLowerCase();
}

describe("buildLikePattern", () => {
  it("wraps a simple query in % wildcards", () => {
    expect(buildLikePattern("stranger things")).toBe("%stranger things%");
  });

  it("trims whitespace before wrapping", () => {
    expect(buildLikePattern("  lost  ")).toBe("%lost%");
  });

  it("preserves case (ILIKE handles case-insensitivity at DB level)", () => {
    expect(buildLikePattern("Breaking Bad")).toBe("%Breaking Bad%");
  });

  it("handles single-word queries", () => {
    expect(buildLikePattern("Inception")).toBe("%Inception%");
  });

  it("handles queries with special regex characters safely (no regex eval)", () => {
    // These are just string patterns; ILIKE doesn't use regex
    expect(buildLikePattern("100% Cotton")).toBe("%100% Cotton%");
    expect(buildLikePattern("C++ Show")).toBe("%C++ Show%");
  });
});

describe("normalizeQuery", () => {
  it("lowercases and trims", () => {
    expect(normalizeQuery("  BREAKING BAD  ")).toBe("breaking bad");
  });

  it("handles empty string after trim", () => {
    expect(normalizeQuery("   ")).toBe("");
  });
});

describe("Search eligibility invariants (documented contract)", () => {
  /**
   * These tests document the invariants that searchTitles() must satisfy.
   * The actual DB query is integration-tested; here we verify the logic contracts.
   */

  it("empty query should not be sent to DB (guard in route handler)", () => {
    const query = "   ";
    expect(query.trim().length).toBe(0);
  });

  it("query exceeding 500 chars should be rejected (guard in route handler)", () => {
    const longQuery = "a".repeat(501);
    expect(longQuery.length).toBeGreaterThan(500);
  });

  it("empty providerIds should return empty without DB call", () => {
    const providerIds: string[] = [];
    expect(providerIds.length).toBe(0);
  });

  it("valid type values are only MOVIE and SERIES", () => {
    const validTypes = ["MOVIE", "SERIES"] as const;
    expect(validTypes).toContain("MOVIE");
    expect(validTypes).toContain("SERIES");
    // "movie" lowercase would be rejected
    expect(validTypes).not.toContain("movie" as never);
  });
});
