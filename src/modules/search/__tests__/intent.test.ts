/**
 * Unit tests for LLM intent schema validation and structural constraint detection.
 *
 * Tests Zod schema rejection/acceptance and hasStructuredConstraints heuristic.
 * No LLM API calls are made.
 */

import { describe, test, expect } from "vitest";
import { SearchIntentSchema, hasStructuredConstraints } from "../intent";

describe("SearchIntentSchema validation", () => {
  test("accepts empty object", () => {
    const result = SearchIntentSchema.safeParse({});
    expect(result.success).toBe(true);
    expect(result.data).toEqual({});
  });

  test("accepts valid MOVIE type", () => {
    const result = SearchIntentSchema.safeParse({ type: "MOVIE" });
    expect(result.success).toBe(true);
    expect(result.data?.type).toBe("MOVIE");
  });

  test("accepts valid SERIES type", () => {
    const result = SearchIntentSchema.safeParse({ type: "SERIES" });
    expect(result.success).toBe(true);
    expect(result.data?.type).toBe("SERIES");
  });

  test("accepts year range", () => {
    const result = SearchIntentSchema.safeParse({ yearMin: 1990, yearMax: 1999 });
    expect(result.success).toBe(true);
    expect(result.data?.yearMin).toBe(1990);
    expect(result.data?.yearMax).toBe(1999);
  });

  test("accepts similarTo within 100 chars", () => {
    const result = SearchIntentSchema.safeParse({ similarTo: "Breaking Bad" });
    expect(result.success).toBe(true);
  });

  test("accepts full valid intent", () => {
    const result = SearchIntentSchema.safeParse({
      type: "MOVIE",
      yearMin: 2000,
      yearMax: 2010,
      similarTo: "Inception",
    });
    expect(result.success).toBe(true);
  });

  test("rejects invalid type 'ANIME'", () => {
    const result = SearchIntentSchema.safeParse({ type: "ANIME" });
    expect(result.success).toBe(false);
  });

  test("rejects year below 1900", () => {
    const result = SearchIntentSchema.safeParse({ yearMin: 1800 });
    expect(result.success).toBe(false);
  });

  test("rejects year above 2030", () => {
    const result = SearchIntentSchema.safeParse({ yearMax: 2050 });
    expect(result.success).toBe(false);
  });

  test("rejects non-integer year", () => {
    const result = SearchIntentSchema.safeParse({ yearMin: 2010.5 });
    expect(result.success).toBe(false);
  });

  test("rejects similarTo longer than 100 chars", () => {
    const result = SearchIntentSchema.safeParse({ similarTo: "x".repeat(101) });
    expect(result.success).toBe(false);
  });

  test("strips unknown keys (availability claim rejected)", () => {
    // Zod strips unknown keys — availability claim cannot survive parsing
    const result = SearchIntentSchema.safeParse({
      type: "MOVIE",
      available: true,       // must not appear in output
      provider: "Netflix",   // must not appear in output
      country: "IL",         // must not appear in output
    });
    expect(result.success).toBe(true);
    // Extra fields stripped by Zod default behavior
    const data = result.data as Record<string, unknown>;
    expect("available" in data).toBe(false);
    expect("provider" in data).toBe(false);
    expect("country" in data).toBe(false);
  });

  test("accepts null for optional fields", () => {
    const result = SearchIntentSchema.safeParse({
      type: null,
      yearMin: null,
      similarTo: null,
    });
    expect(result.success).toBe(true);
  });
});

describe("hasStructuredConstraints", () => {
  test("year pattern triggers constraint detection", () => {
    expect(hasStructuredConstraints("movies from 2010")).toBe(true);
  });

  test("decade reference triggers", () => {
    expect(hasStructuredConstraints("series from the 1990s")).toBe(true);
  });

  test("type word 'movie' triggers", () => {
    expect(hasStructuredConstraints("funny movie")).toBe(true);
  });

  test("type word 'series' triggers", () => {
    expect(hasStructuredConstraints("sci-fi series")).toBe(true);
  });

  test("type word 'show' triggers", () => {
    expect(hasStructuredConstraints("a good show to watch")).toBe(true);
  });

  test("type word 'film' triggers", () => {
    expect(hasStructuredConstraints("foreign film")).toBe(true);
  });

  test("'like X' pattern triggers", () => {
    expect(hasStructuredConstraints("something like Inception")).toBe(true);
  });

  test("'similar to X' pattern triggers", () => {
    expect(hasStructuredConstraints("similar to Breaking Bad")).toBe(true);
  });

  test("pure mood query does NOT trigger", () => {
    expect(hasStructuredConstraints("dark psychological thriller")).toBe(false);
  });

  test("title lookup does NOT trigger", () => {
    expect(hasStructuredConstraints("Game of Thrones")).toBe(false);
  });

  test("genre-only query does NOT trigger", () => {
    expect(hasStructuredConstraints("horror")).toBe(false);
  });
});
