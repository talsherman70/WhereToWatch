import { describe, it, expect } from "vitest";

// V1 provider slugs — the eligibility predicate must reject non-v1 providers.
const V1_PROVIDER_SLUGS = ["netflix", "prime", "apple", "hbo"] as const;
type V1ProviderSlug = (typeof V1_PROVIDER_SLUGS)[number];

// The eligibility predicate: a title is eligible only if it has at least
// one SUBSCRIPTION offer for a V1 provider in the given country.
// This is the same logic the MOTN adapter must apply after each API call.
//
// Note: countryCode is omitted from this test helper because MOTN streaming
// options are already country-scoped at the call site. The production adapter
// passes countryCode to index into streamingOptions[countryCode] before calling
// this predicate, so the array passed here is already country-filtered.
function isEligibleForSubscription(
  streamingOptions: Array<{ service: { id: string }; type: string }>,
  providerSlug: string,
): boolean {
  // Guard: non-V1 providers are not eligible regardless of offer type
  if (!V1_PROVIDER_SLUGS.includes(providerSlug as V1ProviderSlug)) {
    return false;
  }
  return streamingOptions.some(
    (o) => o.service.id === providerSlug && o.type === "subscription",
  );
}

describe("subscription eligibility filter", () => {
  it("returns true when a subscription offer exists for the provider", () => {
    const options = [{ service: { id: "netflix" }, type: "subscription" }];
    expect(isEligibleForSubscription(options, "netflix")).toBe(true);
  });

  it("returns false when only rent/buy offers exist", () => {
    const options = [
      { service: { id: "apple" }, type: "rent" },
      { service: { id: "apple" }, type: "buy" },
    ];
    expect(isEligibleForSubscription(options, "apple")).toBe(false);
  });

  it("returns false when provider is different from requested", () => {
    const options = [{ service: { id: "netflix" }, type: "subscription" }];
    expect(isEligibleForSubscription(options, "prime")).toBe(false);
  });

  it("returns true when mixed offers exist and subscription is present", () => {
    // Apple TV+ real-world case: mix of subscription and rent/buy on same title
    const options = [
      { service: { id: "apple" }, type: "rent" },
      { service: { id: "apple" }, type: "subscription" },
      { service: { id: "apple" }, type: "buy" },
    ];
    expect(isEligibleForSubscription(options, "apple")).toBe(true);
  });

  it("returns false for empty options", () => {
    expect(isEligibleForSubscription([], "netflix")).toBe(false);
  });

  it("returns false when disney+ is in options (not an active v1 provider)", () => {
    const options = [{ service: { id: "disney" }, type: "subscription" }];
    // disney is not in V1_PROVIDER_SLUGS; must not qualify as eligible
    const isV1Provider = V1_PROVIDER_SLUGS.includes("disney" as V1ProviderSlug);
    expect(isV1Provider).toBe(false);
    // The eligibility function must also reject disney (defense in depth)
    expect(isEligibleForSubscription(options, "disney")).toBe(false);
  });
});
