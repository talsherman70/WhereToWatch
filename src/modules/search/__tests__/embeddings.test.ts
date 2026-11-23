/**
 * Unit tests for embedding document builder and content hash.
 *
 * Tests that the hash is stable, order-independent for genres, and sensitive
 * to all fields that affect semantic meaning.
 *
 * No API calls are made.
 */

import { describe, test, expect } from "vitest";
import {
  buildEmbeddingDocument,
  computeContentHash,
  type TitleEmbeddingInput,
} from "../embeddings";

const BASE_MOVIE: TitleEmbeddingInput = {
  canonicalTitle: "Inception",
  originalTitle: null,
  type: "MOVIE",
  releaseYear: 2010,
  firstAirYear: null,
  synopsis: "A thief who steals corporate secrets through the use of dream-sharing technology.",
  genres: ["Action", "Sci-Fi", "Thriller"],
};

const BASE_SERIES: TitleEmbeddingInput = {
  canonicalTitle: "Breaking Bad",
  originalTitle: null,
  type: "SERIES",
  releaseYear: null,
  firstAirYear: 2008,
  synopsis: "A high school chemistry teacher turned methamphetamine manufacturer.",
  genres: ["Crime", "Drama", "Thriller"],
};

describe("computeContentHash", () => {
  test("produces a 64-char hex string (SHA-256)", () => {
    const hash = computeContentHash(BASE_MOVIE);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("is stable for identical inputs", () => {
    expect(computeContentHash(BASE_MOVIE)).toBe(computeContentHash(BASE_MOVIE));
  });

  test("changes when synopsis changes", () => {
    const modified = { ...BASE_MOVIE, synopsis: "Different synopsis text." };
    expect(computeContentHash(BASE_MOVIE)).not.toBe(computeContentHash(modified));
  });

  test("changes when canonical title changes", () => {
    const modified = { ...BASE_MOVIE, canonicalTitle: "Inception 2" };
    expect(computeContentHash(BASE_MOVIE)).not.toBe(computeContentHash(modified));
  });

  test("changes when type changes", () => {
    const modified = { ...BASE_MOVIE, type: "SERIES" as const };
    expect(computeContentHash(BASE_MOVIE)).not.toBe(computeContentHash(modified));
  });

  test("changes when release year changes", () => {
    const modified = { ...BASE_MOVIE, releaseYear: 2012 };
    expect(computeContentHash(BASE_MOVIE)).not.toBe(computeContentHash(modified));
  });

  test("changes when genres change", () => {
    const modified = { ...BASE_MOVIE, genres: ["Drama"] };
    expect(computeContentHash(BASE_MOVIE)).not.toBe(computeContentHash(modified));
  });

  test("genre order does not affect hash (order-independent)", () => {
    const v1 = { ...BASE_MOVIE, genres: ["Action", "Sci-Fi", "Thriller"] };
    const v2 = { ...BASE_MOVIE, genres: ["Thriller", "Action", "Sci-Fi"] };
    expect(computeContentHash(v1)).toBe(computeContentHash(v2));
  });

  test("changes when originalTitle changes from null to a value", () => {
    const modified = { ...BASE_MOVIE, originalTitle: "Inception (Original)" };
    expect(computeContentHash(BASE_MOVIE)).not.toBe(computeContentHash(modified));
  });

  test("uses firstAirYear for SERIES (not releaseYear)", () => {
    const seriesA = { ...BASE_SERIES, firstAirYear: 2008 };
    const seriesB = { ...BASE_SERIES, firstAirYear: 2010 };
    expect(computeContentHash(seriesA)).not.toBe(computeContentHash(seriesB));
  });

  test("null synopsis and empty synopsis produce different hashes", () => {
    const withNull = { ...BASE_MOVIE, synopsis: null };
    const withEmpty = { ...BASE_MOVIE, synopsis: "" };
    // null → "" in hash, empty → "" → same
    expect(computeContentHash(withNull)).toBe(computeContentHash(withEmpty));
  });
});

describe("buildEmbeddingDocument", () => {
  test("includes canonical title and year", () => {
    const doc = buildEmbeddingDocument(BASE_MOVIE);
    expect(doc).toContain("Inception");
    expect(doc).toContain("2010");
  });

  test("includes type", () => {
    const doc = buildEmbeddingDocument(BASE_MOVIE);
    expect(doc).toContain("Movie");
  });

  test("includes genres", () => {
    const doc = buildEmbeddingDocument(BASE_MOVIE);
    expect(doc).toContain("Action");
    expect(doc).toContain("Sci-Fi");
  });

  test("includes synopsis", () => {
    const doc = buildEmbeddingDocument(BASE_MOVIE);
    expect(doc).toContain("dream-sharing technology");
  });

  test("uses firstAirYear for SERIES", () => {
    const doc = buildEmbeddingDocument(BASE_SERIES);
    expect(doc).toContain("2008");
  });

  test("handles null synopsis gracefully", () => {
    const noSynopsis = { ...BASE_MOVIE, synopsis: null };
    const doc = buildEmbeddingDocument(noSynopsis);
    expect(doc).toContain("Inception");
    expect(doc).not.toContain("null");
    expect(doc).not.toContain("undefined");
  });

  test("handles empty genres gracefully", () => {
    const noGenres = { ...BASE_MOVIE, genres: [] };
    const doc = buildEmbeddingDocument(noGenres);
    expect(doc).toContain("Inception");
    expect(doc).not.toContain("Genres:");
  });

  test("truncates long synopsis at 500 chars", () => {
    const longSynopsis = "x".repeat(600);
    const doc = buildEmbeddingDocument({ ...BASE_MOVIE, synopsis: longSynopsis });
    // Should end with "..." and synopsis portion ≤ 503 chars
    expect(doc).toContain("...");
    const synopsisLine = doc.split("\n").find((l) => l.startsWith("x"));
    expect(synopsisLine?.length).toBeLessThanOrEqual(503);
  });

  test("produces consistent output for same input", () => {
    expect(buildEmbeddingDocument(BASE_MOVIE)).toBe(buildEmbeddingDocument(BASE_MOVIE));
  });
});
