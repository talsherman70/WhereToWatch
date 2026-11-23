/**
 * Provider configuration for the availability adapter layer.
 *
 * V1: MovieOfTheNightAdapter only — covers Netflix, Prime Video, Apple TV+, Max.
 * Disney+ is deferred to v2. Uncomment tmdbWatchProviders when ready.
 */

export const V1_PROVIDER_SLUGS = ["netflix", "prime", "apple", "hbo"] as const;
export type V1ProviderSlug = (typeof V1_PROVIDER_SLUGS)[number];

export const PROVIDER_DISPLAY_NAMES: Record<V1ProviderSlug, string> = {
  netflix: "Netflix",
  prime: "Prime Video",
  apple: "Apple TV+",
  hbo: "Max",
};

export const MOTN_ADAPTER_CONFIG = {
  countryCode: "il",
  providerMap: {
    netflix: "netflix",
    prime: "prime",
    apple: "apple",
    hbo: "hbo",
    // disney: not covered by MOTN IL — deferred to v2
  } as const,
  options: {} as Record<string, unknown>,
} as const;

// V2: uncomment and configure after Disney+ TMDB validation
// export const TMDB_ADAPTER_CONFIG = { ... };
