import { describe, it, expect } from "vitest";

// INVARIANT: season numbers are derived from array position (index + 1).
// This test documents and validates that assumption.
function deriveSeasonNumber(seasons: unknown[], index: number): number {
  if (index < 0 || index >= seasons.length) {
    throw new RangeError(`Season index ${index} out of range (0–${seasons.length - 1})`);
  }
  return index + 1;
}

describe("season number derivation", () => {
  it("maps index 0 to season 1", () => {
    expect(deriveSeasonNumber(["s1", "s2", "s3"], 0)).toBe(1);
  });

  it("maps index 2 to season 3", () => {
    expect(deriveSeasonNumber(["s1", "s2", "s3"], 2)).toBe(3);
  });

  it("throws for negative index", () => {
    expect(() => deriveSeasonNumber(["s1"], -1)).toThrow(RangeError);
  });

  it("throws for out-of-bounds index", () => {
    expect(() => deriveSeasonNumber(["s1", "s2"], 5)).toThrow(RangeError);
  });
});
