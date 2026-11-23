/**
 * Guest subscription context helpers.
 *
 * Guest provider selection is stored in the `sd_providers` cookie as a
 * comma-separated list of provider slugs (e.g. "netflix,hbo").
 *
 * The same value is kept in localStorage for durability.
 * The cookie enables SSR pages to read selected providers without a client round-trip.
 *
 * Valid slugs are enforced server-side; invalid slugs in the cookie are ignored.
 */

export const GUEST_PROVIDERS_COOKIE = "sd_providers";
export const GUEST_PROVIDERS_MAX_AGE = 365 * 24 * 60 * 60; // 1 year

/** Parse cookie value to slug array, filtering empty strings. */
export function parseGuestProviderCookie(value: string | undefined | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

/** Serialise slug array to cookie value. */
export function serializeGuestProviderCookie(slugs: string[]): string {
  return slugs.join(",");
}
