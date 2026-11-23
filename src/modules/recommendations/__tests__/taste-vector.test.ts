/**
 * Unit tests for taste-vector.ts (Checkpoint D).
 *
 * Uses mocked DB and signals — no DB or external API calls.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { l2Normalize, computeTasteVectors, TASTE_VECTOR_MIN_SOURCES, EMBEDDING_DIMENSIONS } from "../taste-vector";
import type { PreferenceSignals } from "../../interactions/signals";

// ── l2Normalize ────────────────────────────────────────────────────────────

describe("l2Normalize", () => {
  it("normalizes a simple vector to unit length", () => {
    const v = [3, 4]; // norm = 5
    const result = l2Normalize(v);
    expect(result).not.toBeNull();
    expect(result![0]).toBeCloseTo(0.6, 5);
    expect(result![1]).toBeCloseTo(0.8, 5);
  });

  it("returns unit-length vector (norm ≈ 1.0)", () => {
    const v = [1, 2, 3, 4];
    const result = l2Normalize(v);
    expect(result).not.toBeNull();
    const norm = Math.sqrt(result!.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1.0, 10);
  });

  it("returns null for zero vector", () => {
    expect(l2Normalize([0, 0, 0])).toBeNull();
  });

  it("returns null for near-zero vector (norm < 1e-9)", () => {
    expect(l2Normalize([1e-15, 1e-15])).toBeNull();
  });

  it("handles single-element vector", () => {
    const result = l2Normalize([5]);
    expect(result).not.toBeNull();
    expect(result![0]).toBeCloseTo(1.0, 10);
  });

  it("handles negative values correctly", () => {
    const v = [-3, 4]; // norm = 5
    const result = l2Normalize(v);
    expect(result).not.toBeNull();
    expect(result![0]).toBeCloseTo(-0.6, 5);
    expect(result![1]).toBeCloseTo(0.8, 5);
  });
});

// ── computeTasteVectors ─────────────────────────────────────────────────────

// Mock the signals module
vi.mock("../../interactions/signals", () => ({
  computePreferenceSignals: vi.fn(),
  WARM_START_MIN_SIGNALS: 3,
}));

import { computePreferenceSignals } from "../../interactions/signals";

const mockComputePreferenceSignals = vi.mocked(computePreferenceSignals);

/** Creates a mock DB that returns given embedding rows. */
function makeMockDb(embeddingRows: Array<{ title_id: string; embedding: string; canonical_title: string }>) {
  return {
    execute: vi.fn().mockResolvedValue(embeddingRows),
  } as unknown as Parameters<typeof computeTasteVectors>[0];
}

/** Creates a 512-dim embedding as "[0,0,...,val,...]" with `val` at index 0. */
function makeEmbedding512(val: number): number[] {
  const arr = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  arr[0] = val;
  return arr;
}

function embeddingToString(v: number[]): string {
  return `[${v.join(",")}]`;
}

describe("computeTasteVectors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null vectors when there are no positive signals", async () => {
    mockComputePreferenceSignals.mockResolvedValue({
      positive: [],
      negative: [],
      isWarm: false,
      totalSignals: 0,
    } satisfies PreferenceSignals);

    const db = makeMockDb([]);
    const result = await computeTasteVectors(db, "user-1");

    expect(result.positive).toBeNull();
    expect(result.negative).toBeNull();
    expect(result.sourceCount).toBe(0);
    expect(result.isWarm).toBe(false);
  });

  it("returns null vectors when no embeddings are found", async () => {
    mockComputePreferenceSignals.mockResolvedValue({
      positive: [{ titleId: "t1", weight: 1.0, source: "rating" }],
      negative: [],
      isWarm: false,
      totalSignals: 1,
    } satisfies PreferenceSignals);

    const db = makeMockDb([]); // no embeddings
    const result = await computeTasteVectors(db, "user-1");

    expect(result.positive).toBeNull();
    expect(result.sourceCount).toBe(0);
  });

  it("computes positive vector and returns L2-normalized result", async () => {
    mockComputePreferenceSignals.mockResolvedValue({
      positive: [
        { titleId: "t1", weight: 1.0, source: "rating" },
        { titleId: "t2", weight: 0.5, source: "watchlisted" },
      ],
      negative: [],
      isWarm: false,
      totalSignals: 2,
    } satisfies PreferenceSignals);

    const emb1 = makeEmbedding512(1); // unit on dim 0
    const emb2 = makeEmbedding512(0); // zero vector — but wait, let's make it valid
    emb2[1] = 1; // unit on dim 1

    const db = makeMockDb([
      { title_id: "t1", embedding: embeddingToString(emb1), canonical_title: "Title One" },
      { title_id: "t2", embedding: embeddingToString(emb2), canonical_title: "Title Two" },
    ]);

    const result = await computeTasteVectors(db, "user-1");

    expect(result.positive).not.toBeNull();
    // Verify it is L2-normalized (norm ≈ 1.0)
    const norm = Math.sqrt(result.positive!.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1.0, 8);
    expect(result.sourceCount).toBe(2);
  });

  it("isWarm = true when sourceCount >= TASTE_VECTOR_MIN_SOURCES", async () => {
    expect(TASTE_VECTOR_MIN_SOURCES).toBe(2);

    const embs = [
      { title_id: "t1", embedding: embeddingToString(makeEmbedding512(1)), canonical_title: "A" },
      { title_id: "t2", embedding: embeddingToString(makeEmbedding512(0.5)), canonical_title: "B" },
    ];
    // Fix t2 to be non-zero
    const emb2 = makeEmbedding512(0);
    emb2[1] = 1;
    if (embs[1]) embs[1].embedding = embeddingToString(emb2);

    mockComputePreferenceSignals.mockResolvedValue({
      positive: [
        { titleId: "t1", weight: 1.0, source: "rating" },
        { titleId: "t2", weight: 0.75, source: "rating" },
      ],
      negative: [],
      isWarm: true,
      totalSignals: 2,
    } satisfies PreferenceSignals);

    const db = makeMockDb(embs);
    const result = await computeTasteVectors(db, "user-1");

    expect(result.sourceCount).toBe(2);
    expect(result.isWarm).toBe(true);
  });

  it("isWarm = false when sourceCount < TASTE_VECTOR_MIN_SOURCES", async () => {
    mockComputePreferenceSignals.mockResolvedValue({
      positive: [{ titleId: "t1", weight: 1.0, source: "rating" }],
      negative: [],
      isWarm: false,
      totalSignals: 1,
    } satisfies PreferenceSignals);

    const db = makeMockDb([
      { title_id: "t1", embedding: embeddingToString(makeEmbedding512(1)), canonical_title: "A" },
    ]);

    const result = await computeTasteVectors(db, "user-1");
    expect(result.sourceCount).toBe(1);
    expect(result.isWarm).toBe(false);
  });

  it("selects anchor as the highest-weight positive signal with an embedding", async () => {
    // signals.positive is sorted by weight desc already (from computePreferenceSignals)
    mockComputePreferenceSignals.mockResolvedValue({
      positive: [
        { titleId: "t1", weight: 1.0, source: "rating" },   // highest weight
        { titleId: "t2", weight: 0.75, source: "rating" },
        { titleId: "t3", weight: 0.5, source: "watchlisted" },
      ],
      negative: [],
      isWarm: true,
      totalSignals: 3,
    } satisfies PreferenceSignals);

    const emb = makeEmbedding512(1);
    const emb2 = makeEmbedding512(0); emb2[1] = 1;
    const emb3 = makeEmbedding512(0); emb3[2] = 1;

    const db = makeMockDb([
      { title_id: "t1", embedding: embeddingToString(emb), canonical_title: "Best Title" },
      { title_id: "t2", embedding: embeddingToString(emb2), canonical_title: "Second Title" },
      { title_id: "t3", embedding: embeddingToString(emb3), canonical_title: "Third Title" },
    ]);

    const result = await computeTasteVectors(db, "user-1");

    expect(result.anchorTitleId).toBe("t1");
    expect(result.anchorTitleName).toBe("Best Title");
    expect(result.anchorWeight).toBe(1.0);
    expect(result.anchorSource).toBe("rating");
  });

  it("computes a negative vector when negative signals exist", async () => {
    mockComputePreferenceSignals.mockResolvedValue({
      positive: [{ titleId: "t1", weight: 1.0, source: "rating" }],
      negative: [{ titleId: "t2", weight: -0.5, source: "rating" }],
      isWarm: false,
      totalSignals: 2,
    } satisfies PreferenceSignals);

    const emb1 = makeEmbedding512(1);
    const emb2 = makeEmbedding512(0); emb2[1] = 1;

    const db = makeMockDb([
      { title_id: "t1", embedding: embeddingToString(emb1), canonical_title: "A" },
      { title_id: "t2", embedding: embeddingToString(emb2), canonical_title: "B" },
    ]);

    const result = await computeTasteVectors(db, "user-1");
    expect(result.negative).not.toBeNull();
    const norm = Math.sqrt(result.negative!.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1.0, 8);
  });

  it("returns null negative vector when no negative signals exist", async () => {
    mockComputePreferenceSignals.mockResolvedValue({
      positive: [{ titleId: "t1", weight: 1.0, source: "rating" }],
      negative: [],
      isWarm: false,
      totalSignals: 1,
    } satisfies PreferenceSignals);

    const db = makeMockDb([
      { title_id: "t1", embedding: embeddingToString(makeEmbedding512(1)), canonical_title: "A" },
    ]);

    const result = await computeTasteVectors(db, "user-1");
    expect(result.negative).toBeNull();
  });
});
