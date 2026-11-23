/**
 * Unit tests for RRF fusion and exact title boost logic.
 *
 * Tests pure algorithmic functions — no DB or API calls.
 */

import { describe, test, expect } from "vitest";
import { reciprocalRankFusion, applyExactBoost } from "../hybrid";

describe("reciprocalRankFusion", () => {
  test("title in both lists scores higher than title in one list", () => {
    const lexical = ["a", "b", "c"];
    const semantic = ["b", "d", "e"];

    const scores = reciprocalRankFusion(lexical, semantic);

    // "b" appears in both → higher score than "a" (lexical only) or "d" (semantic only)
    expect(scores.get("b")!).toBeGreaterThan(scores.get("a")!);
    expect(scores.get("b")!).toBeGreaterThan(scores.get("d")!);
  });

  test("rank-1 lexical item scores 1/(60+1+1) ≈ 0.0161", () => {
    const scores = reciprocalRankFusion(["a"], []);
    // rank=0, so score = 1/(60+0+1) = 1/61
    expect(scores.get("a")).toBeCloseTo(1 / 61, 5);
  });

  test("rank-1 in both lists scores double a rank-1 in one list", () => {
    const scores = reciprocalRankFusion(["a"], ["a"]);
    expect(scores.get("a")).toBeCloseTo(2 / 61, 5);
  });

  test("title only in semantic list gets a score", () => {
    const scores = reciprocalRankFusion([], ["x", "y"]);
    expect(scores.get("x")).toBeGreaterThan(0);
    expect(scores.get("y")).toBeGreaterThan(0);
    // rank 0 scores higher than rank 1
    expect(scores.get("x")!).toBeGreaterThan(scores.get("y")!);
  });

  test("empty inputs return empty map", () => {
    expect(reciprocalRankFusion([], []).size).toBe(0);
  });

  test("custom k value affects scores proportionally", () => {
    const scores10 = reciprocalRankFusion(["a"], [], 10);
    const scores60 = reciprocalRankFusion(["a"], [], 60);
    // k=10 gives higher score for rank-1 hit than k=60
    expect(scores10.get("a")!).toBeGreaterThan(scores60.get("a")!);
  });

  test("all candidate IDs are present in merged result", () => {
    const lexical = ["a", "b"];
    const semantic = ["b", "c"];
    const scores = reciprocalRankFusion(lexical, semantic);
    expect(scores.has("a")).toBe(true);
    expect(scores.has("b")).toBe(true);
    expect(scores.has("c")).toBe(true);
    expect(scores.size).toBe(3);
  });
});

describe("applyExactBoost", () => {
  const candidates = [
    { id: "1", canonicalTitle: "Inception", originalTitle: null },
    { id: "2", canonicalTitle: "The Dark Knight", originalTitle: null },
    { id: "3", canonicalTitle: "Parasite", originalTitle: "기생충" },
  ];

  test("exact canonical title match gets Infinity score", () => {
    const scores = new Map([
      ["1", 0.05],
      ["2", 0.08],
    ]);
    const boosted = applyExactBoost(scores, candidates, "Inception");
    expect(boosted.get("1")).toBe(Infinity);
    // Other scores unchanged
    expect(boosted.get("2")).toBe(0.08);
  });

  test("match is case-insensitive", () => {
    const scores = new Map([["1", 0.05]]);
    const boosted = applyExactBoost(scores, candidates, "inception");
    expect(boosted.get("1")).toBe(Infinity);
  });

  test("exact original title match gets Infinity score", () => {
    const scores = new Map([["3", 0.07]]);
    const boosted = applyExactBoost(scores, candidates, "기생충");
    expect(boosted.get("3")).toBe(Infinity);
  });

  test("partial match does NOT get boosted", () => {
    const scores = new Map([["2", 0.08]]);
    const boosted = applyExactBoost(scores, candidates, "Dark Knight");
    // "Dark Knight" !== "The Dark Knight"
    expect(boosted.get("2")).toBe(0.08);
  });

  test("no match → scores unchanged", () => {
    const scores = new Map([
      ["1", 0.05],
      ["2", 0.08],
    ]);
    const boosted = applyExactBoost(scores, candidates, "xyznotexistent");
    expect(boosted.get("1")).toBe(0.05);
    expect(boosted.get("2")).toBe(0.08);
  });

  test("exact match always sorts first after boost (Infinity > any RRF score)", () => {
    const scores = new Map([
      ["1", 0.03], // exact match — should be boosted
      ["2", 0.99], // very high RRF score
    ]);
    const boosted = applyExactBoost(scores, candidates, "Inception");
    const sorted = Array.from(boosted.keys()).sort(
      (a, b) => boosted.get(b)! - boosted.get(a)!,
    );
    expect(sorted[0]).toBe("1"); // exact match wins
  });
});
