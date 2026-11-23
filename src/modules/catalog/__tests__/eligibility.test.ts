import { describe, it, expect } from "vitest";
import { isSubscriptionEligible, ELIGIBLE_STATUSES } from "../eligibility";
import type { ObservationLike } from "../eligibility";

// ── isSubscriptionEligible (pure predicate) ────────────────────────────────

describe("isSubscriptionEligible", () => {
  const base: ObservationLike = {
    offerType: "SUBSCRIPTION",
    status: "VERIFIED",
    countryCode: "IL",
  };

  it("returns true for SUBSCRIPTION + VERIFIED", () => {
    expect(isSubscriptionEligible(base)).toBe(true);
  });

  it("returns true for SUBSCRIPTION + STALE", () => {
    expect(isSubscriptionEligible({ ...base, status: "STALE" })).toBe(true);
  });

  it("returns false for SUBSCRIPTION + UNVERIFIED", () => {
    expect(isSubscriptionEligible({ ...base, status: "UNVERIFIED" })).toBe(false);
  });

  it("returns false for SUBSCRIPTION + UNAVAILABLE", () => {
    expect(isSubscriptionEligible({ ...base, status: "UNAVAILABLE" })).toBe(false);
  });

  it("returns false for RENT + VERIFIED", () => {
    expect(isSubscriptionEligible({ ...base, offerType: "RENT" })).toBe(false);
  });

  it("returns false for BUY + VERIFIED", () => {
    expect(isSubscriptionEligible({ ...base, offerType: "BUY" })).toBe(false);
  });

  it("returns false for FREE + VERIFIED", () => {
    expect(isSubscriptionEligible({ ...base, offerType: "FREE" })).toBe(false);
  });

  it("returns false for UNKNOWN offer type", () => {
    expect(isSubscriptionEligible({ ...base, offerType: "UNKNOWN" })).toBe(false);
  });

  it("ELIGIBLE_STATUSES contains exactly VERIFIED and STALE", () => {
    expect(ELIGIBLE_STATUSES).toContain("VERIFIED");
    expect(ELIGIBLE_STATUSES).toContain("STALE");
    expect(ELIGIBLE_STATUSES).not.toContain("UNVERIFIED");
    expect(ELIGIBLE_STATUSES).not.toContain("UNAVAILABLE");
    expect(ELIGIBLE_STATUSES).toHaveLength(2);
  });
});
