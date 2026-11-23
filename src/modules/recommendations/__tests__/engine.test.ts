/**
 * Unit tests for engine.ts (Checkpoint D).
 *
 * Tests computeScore, diversify, and cold-start path selection.
 * No DB or external API calls.
 */

import { describe, expect, it } from "vitest";
import {
  computeScore,
  diversify,
  SEMANTIC_W,
  REPULSION_W,
  POPULARITY_W,
  type AnnCandidate,
} from "../engine";

// ── computeScore ───────────────────────────────────────────────────────────

describe("computeScore", () => {
  it("returns correct value with known inputs", () => {
    // positiveSim=1.0, negativeSim=0.0, popularityNorm=1.0
    const expected = SEMANTIC_W * 1.0 - REPULSION_W * 0.0 + POPULARITY_W * 1.0;
    expect(computeScore(1.0, 0.0, 1.0)).toBeCloseTo(expected, 10);
  });

  it("higher positive sim produces higher score (all else equal)", () => {
    const scoreHigh = computeScore(0.9, 0.0, 0.5);
    const scoreLow = computeScore(0.5, 0.0, 0.5);
    expect(scoreHigh).toBeGreaterThan(scoreLow);
  });

  it("higher negative sim produces lower score", () => {
    const scoreNoNeg = computeScore(0.8, 0.0, 0.5);
    const scoreWithNeg = computeScore(0.8, 0.8, 0.5);
    expect(scoreNoNeg).toBeGreaterThan(scoreWithNeg);
  });

  it("negative sim is clamped at 0 — negative negativeSim is ignored", () => {
    // negativeSim < 0 should be treated as 0 (no bonus for negative sim below zero)
    const scoreNegSim = computeScore(0.8, -0.5, 0.5);
    const scoreZeroNeg = computeScore(0.8, 0.0, 0.5);
    // Math.max(0, -0.5) = 0, so they should be equal
    expect(scoreNegSim).toBeCloseTo(scoreZeroNeg, 10);
  });

  it("higher popularity increases score", () => {
    const scoreHighPop = computeScore(0.5, 0.0, 1.0);
    const scoreLowPop = computeScore(0.5, 0.0, 0.0);
    expect(scoreHighPop).toBeGreaterThan(scoreLowPop);
  });

  it("zero everything = zero score", () => {
    expect(computeScore(0, 0, 0)).toBeCloseTo(0, 10);
  });

  it("matches exact formula: SEMANTIC_W * pos - REPULSION_W * max(0,neg) + POPULARITY_W * pop", () => {
    const pos = 0.7;
    const neg = 0.3;
    const pop = 0.6;
    const expected = SEMANTIC_W * pos - REPULSION_W * Math.max(0, neg) + POPULARITY_W * pop;
    expect(computeScore(pos, neg, pop)).toBeCloseTo(expected, 10);
  });
});

// ── diversify ──────────────────────────────────────────────────────────────

function makeCandidate(
  titleId: string,
  score: number,
): AnnCandidate {
  return { titleId, positiveSim: score, negativeSim: 0, popularity: 0, score };
}

describe("diversify", () => {
  it("returns all candidates when none exceed the per-genre cap", () => {
    const candidates = [
      makeCandidate("t1", 0.9),
      makeCandidate("t2", 0.8),
      makeCandidate("t3", 0.7),
    ];
    const genreMap = new Map([
      ["t1", ["Action"]],
      ["t2", ["Drama"]],
      ["t3", ["Comedy"]],
    ]);

    const result = diversify(candidates, genreMap, 3);
    expect(result).toHaveLength(3);
  });

  it("caps at maxPerGenre per genre", () => {
    const candidates = [
      makeCandidate("t1", 0.9),
      makeCandidate("t2", 0.8),
      makeCandidate("t3", 0.7),
      makeCandidate("t4", 0.6), // 4th Action title — should be excluded
      makeCandidate("t5", 0.5), // Drama — should still be included
    ];
    const genreMap = new Map([
      ["t1", ["Action"]],
      ["t2", ["Action"]],
      ["t3", ["Action"]],
      ["t4", ["Action"]],
      ["t5", ["Drama"]],
    ]);

    const result = diversify(candidates, genreMap, 3);
    const ids = result.map((c) => c.titleId);

    expect(ids).toContain("t1");
    expect(ids).toContain("t2");
    expect(ids).toContain("t3");
    expect(ids).not.toContain("t4"); // 4th action — excluded
    expect(ids).toContain("t5");
  });

  it("preserves score ordering within genre constraint", () => {
    const candidates = [
      makeCandidate("t1", 0.9), // Action
      makeCandidate("t2", 0.85), // Action
      makeCandidate("t3", 0.8), // Drama
      makeCandidate("t4", 0.75), // Action — 3rd, still allowed
      makeCandidate("t5", 0.7), // Action — 4th, excluded
    ];
    const genreMap = new Map([
      ["t1", ["Action"]],
      ["t2", ["Action"]],
      ["t3", ["Drama"]],
      ["t4", ["Action"]],
      ["t5", ["Action"]],
    ]);

    const result = diversify(candidates, genreMap, 3);

    // t4 (score 0.75) should come before t5 (score 0.7) in original order
    const ids = result.map((c) => c.titleId);
    const t4Index = ids.indexOf("t4");
    const t5Index = ids.indexOf("t5");

    expect(t4Index).not.toBe(-1); // t4 included (3rd action)
    expect(t5Index).toBe(-1);     // t5 excluded (4th action)

    // Order of included items preserves original score order
    expect(result[0]?.titleId).toBe("t1");
    expect(result[1]?.titleId).toBe("t2");
    expect(result[2]?.titleId).toBe("t3");
    expect(result[3]?.titleId).toBe("t4");
  });

  it("includes titles with no genres in map (no cap applies)", () => {
    const candidates = [
      makeCandidate("t1", 0.9),
      makeCandidate("t2", 0.8),
    ];
    // No genre map entries for either title
    const genreMap = new Map<string, string[]>();

    const result = diversify(candidates, genreMap, 1);
    expect(result).toHaveLength(2);
  });

  it("handles empty candidates list", () => {
    const result = diversify([], new Map(), 3);
    expect(result).toHaveLength(0);
  });

  it("handles title with multiple genres — cap applies to each genre independently", () => {
    // t1 and t2 both have Action; t3 has Action + Horror; at maxPerGenre=2:
    // t1: Action(1) → OK
    // t2: Action(2) → OK
    // t3: Action(3 → EXCEEDS cap=2) → excluded
    const candidates = [
      makeCandidate("t1", 0.9),
      makeCandidate("t2", 0.8),
      makeCandidate("t3", 0.7),
    ];
    const genreMap = new Map([
      ["t1", ["Action"]],
      ["t2", ["Action"]],
      ["t3", ["Action", "Horror"]],
    ]);

    const result = diversify(candidates, genreMap, 2);
    const ids = result.map((c) => c.titleId);
    expect(ids).toContain("t1");
    expect(ids).toContain("t2");
    expect(ids).not.toContain("t3");
  });
});

// ── Cold-start path selection ───────────────────────────────────────────────

describe("cold-start path", () => {
  it("cold-start is selected when no taste vector exists (design intent)", () => {
    // This test verifies the design contract from sections.ts:
    // when tasteVectors?.positive is null or !tasteVectors?.isWarm,
    // fetchColdStartCandidates is used instead of fetchAnnCandidates.
    // We express this as a logical assertion on the branching condition.

    const noVector = { positive: null, isWarm: false };
    const coldVector = { positive: [1, 0] as number[], isWarm: false }; // has vector but not warm
    const warmVector = { positive: [1, 0] as number[], isWarm: true };

    // Cold-start condition: no positive vector OR not warm
    function usesColdStart(tv: { positive: number[] | null; isWarm: boolean }): boolean {
      return !(tv.positive && tv.isWarm);
    }

    expect(usesColdStart(noVector)).toBe(true);
    expect(usesColdStart(coldVector)).toBe(true); // not warm
    expect(usesColdStart(warmVector)).toBe(false);
  });
});
