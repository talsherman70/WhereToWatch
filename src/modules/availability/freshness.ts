/**
 * Freshness policy helpers for availability observations.
 *
 * Sources:
 * - docs/DATA_SOURCE_FEASIBILITY.md §2.6 (data updated continuously)
 * - docs/DATA_SOURCE_FEASIBILITY.md §2.7 (image URL expiry 6–12 months)
 * - SPEC §10.3 (freshness policy, TTL, stale transitions)
 */

/**
 * Default TTL in days when MOTN does not supply an `expiresOn` timestamp.
 * Conservative estimate; most subscription options do not carry explicit expiry.
 */
export const DEFAULT_AVAILABILITY_TTL_DAYS = 90;

/**
 * Convert a MOTN `expiresOn` Unix timestamp to a Date, or return a default
 * TTL-based `validUntil` when `expiresOn` is absent or zero.
 *
 * SPEC §10.3: "scheduled refresh prioritizes popular and expiring observations."
 */
export function computeValidUntil(
  expiresOn: number | undefined,
  checkedAt: Date,
  defaultTtlDays = DEFAULT_AVAILABILITY_TTL_DAYS,
): Date {
  if (expiresOn != null && expiresOn > 0) {
    return new Date(expiresOn * 1000);
  }
  const d = new Date(checkedAt.getTime());
  d.setDate(d.getDate() + defaultTtlDays);
  return d;
}

/**
 * Extract poster/backdrop URL expiry from a MOTN CDN signed URL.
 *
 * CDN URLs carry `?Expires=UNIX_TIMESTAMP` in the query string.
 * Returns null if the URL is absent, unparseable, or lacks an Expires parameter.
 *
 * DATA_SOURCE_FEASIBILITY §2.7: "Poster and backdrop URLs are only valid for
 * 6 months to 1 year. Local storage of image URLs must track expiry."
 */
export function extractPosterExpiry(url: string | null | undefined): Date | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const exp = u.searchParams.get("Expires");
    if (!exp) return null;
    const ts = parseInt(exp, 10);
    if (!isFinite(ts) || ts <= 0) return null;
    return new Date(ts * 1000);
  } catch {
    return null;
  }
}

/**
 * Returns true when the observation is still within its valid window.
 * A null `validUntil` means the TTL is unknown — treat as valid (conservative).
 */
export function isWithinTtl(validUntil: Date | null, now = new Date()): boolean {
  if (validUntil === null) return true;
  return validUntil > now;
}
