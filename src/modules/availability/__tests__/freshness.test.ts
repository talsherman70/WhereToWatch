import { describe, it, expect } from "vitest";
import {
  computeValidUntil,
  extractPosterExpiry,
  isWithinTtl,
  DEFAULT_AVAILABILITY_TTL_DAYS,
} from "../freshness";

describe("computeValidUntil", () => {
  const checkedAt = new Date("2026-01-01T00:00:00Z");

  it("uses expiresOn when provided", () => {
    const expiresOn = 1800000000; // 2027-01-15T08:00:00Z
    const result = computeValidUntil(expiresOn, checkedAt);
    expect(result.getTime()).toBe(expiresOn * 1000);
  });

  it("falls back to default TTL when expiresOn is undefined", () => {
    const result = computeValidUntil(undefined, checkedAt);
    const expected = new Date(checkedAt);
    expected.setDate(expected.getDate() + DEFAULT_AVAILABILITY_TTL_DAYS);
    expect(result.getTime()).toBe(expected.getTime());
  });

  it("falls back to default TTL when expiresOn is 0", () => {
    const result = computeValidUntil(0, checkedAt);
    const expected = new Date(checkedAt);
    expected.setDate(expected.getDate() + DEFAULT_AVAILABILITY_TTL_DAYS);
    expect(result.getTime()).toBe(expected.getTime());
  });

  it("respects custom ttlDays", () => {
    const result = computeValidUntil(undefined, checkedAt, 30);
    const expected = new Date(checkedAt);
    expected.setDate(expected.getDate() + 30);
    expect(result.getTime()).toBe(expected.getTime());
  });

  it("does not mutate the checkedAt argument", () => {
    const original = checkedAt.getTime();
    computeValidUntil(undefined, checkedAt);
    expect(checkedAt.getTime()).toBe(original);
  });
});

describe("extractPosterExpiry", () => {
  // Real URL shape from MOTN fixture (Expires value is a Unix timestamp)
  const motnUrl =
    "https://cdn.movieofthenight.com/show/10253/poster/vertical/en/480.jpg" +
    "?Expires=1819934582&Signature=FAKE&Key-Pair-Id=KK4HN3OO4AT5R";

  it("extracts expiry from a valid MOTN CDN URL", () => {
    const result = extractPosterExpiry(motnUrl);
    expect(result).not.toBeNull();
    expect(result!.getTime()).toBe(1819934582 * 1000);
  });

  it("returns null for null input", () => {
    expect(extractPosterExpiry(null)).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(extractPosterExpiry("")).toBeNull();
  });

  it("returns null for URLs without an Expires param", () => {
    expect(extractPosterExpiry("https://example.com/image.jpg")).toBeNull();
  });

  it("returns null for an unparseable URL", () => {
    expect(extractPosterExpiry("not-a-url")).toBeNull();
  });
});

describe("isWithinTtl", () => {
  it("returns true when validUntil is in the future", () => {
    const future = new Date(Date.now() + 86_400_000); // +1 day
    expect(isWithinTtl(future)).toBe(true);
  });

  it("returns false when validUntil is in the past", () => {
    const past = new Date(Date.now() - 1000);
    expect(isWithinTtl(past)).toBe(false);
  });

  it("returns true when validUntil is null (unknown TTL is treated as valid)", () => {
    expect(isWithinTtl(null)).toBe(true);
  });

  it("respects the now argument", () => {
    const ts = new Date("2026-06-01T00:00:00Z");
    const before = new Date("2026-05-31T00:00:00Z");
    const after = new Date("2026-06-02T00:00:00Z");
    expect(isWithinTtl(ts, before)).toBe(true);
    expect(isWithinTtl(ts, after)).toBe(false);
  });
});
