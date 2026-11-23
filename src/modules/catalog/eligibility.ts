/**
 * Deterministic availability eligibility queries.
 *
 * A title is eligible for browse/search/recommendations when at least one
 * availability_observations row exists with:
 *   - offer_type = 'SUBSCRIPTION'
 *   - status IN ('VERIFIED', 'STALE')
 *   - provider_id in the user's selected providers
 *   - country_code = the configured country
 *
 * STALE observations are eligible but must be surfaced with a warning (FR-012).
 * UNVERIFIED observations are never eligible.
 * Series-level observations do NOT imply season availability (FR-014).
 *
 * This module contains two layers:
 * 1. Pure predicate (`isSubscriptionEligible`) — used in unit tests with no DB
 * 2. Drizzle query helpers (`buildEligibilityCondition`, etc.) — used at runtime
 */

import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
// Import schema tables directly to avoid triggering the DB singleton at module load time
// (required for unit tests that run without DATABASE_URL)
import { availabilityObservations, providers } from "../../lib/db/schema";

// ── Eligibility status sets ────────────────────────────────────────────────

/** Statuses that make an observation eligible for browse/recommendations. */
export const ELIGIBLE_STATUSES = ["VERIFIED", "STALE"] as const;
export type EligibleStatus = (typeof ELIGIBLE_STATUSES)[number];

// ── Pure predicate (unit-testable, no DB) ─────────────────────────────────

export interface ObservationLike {
  offerType: string;
  status: string;
  countryCode: string;
  providerSlug?: string;
  providerId?: string;
}

/**
 * Returns true when a single observation qualifies a title as subscription-eligible.
 *
 * Used in unit tests and as inline documentation of the eligibility rule.
 */
export function isSubscriptionEligible(obs: ObservationLike): boolean {
  return (
    obs.offerType === "SUBSCRIPTION" &&
    (obs.status === "VERIFIED" || obs.status === "STALE")
  );
}

// ── Drizzle query helpers ─────────────────────────────────────────────────

/**
 * Returns a Drizzle WHERE condition for subscription-eligible observations
 * scoped to the given provider UUIDs and country code.
 *
 * Used as a subquery inside browse/search queries (not a standalone SELECT).
 */
export function buildEligibilityCondition(
  providerIds: string[],
  countryCode: string,
) {
  return and(
    eq(availabilityObservations.offerType, "SUBSCRIPTION"),
    or(
      eq(availabilityObservations.status, "VERIFIED"),
      eq(availabilityObservations.status, "STALE"),
    ),
    eq(availabilityObservations.countryCode, countryCode.toUpperCase()),
    inArray(availabilityObservations.providerId, providerIds),
  );
}

/**
 * Returns the set of title UUIDs that are subscription-eligible for the given
 * provider IDs and country. Includes both VERIFIED and STALE (caller must
 * distinguish and add stale warnings per FR-012).
 */
export async function getEligibleTitleIds(
  db: Db,
  providerIds: string[],
  countryCode: string,
): Promise<string[]> {
  if (providerIds.length === 0) return [];

  const rows = await db
    .selectDistinct({ titleId: availabilityObservations.titleId })
    .from(availabilityObservations)
    .where(buildEligibilityCondition(providerIds, countryCode));

  return rows.map((r) => r.titleId);
}

/**
 * Returns true when a specific title has at least one subscription-eligible
 * observation for the given providers and country.
 */
export async function isTitleEligible(
  db: Db,
  titleId: string,
  providerIds: string[],
  countryCode: string,
): Promise<boolean> {
  if (providerIds.length === 0) return false;

  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(availabilityObservations)
    .where(
      and(
        eq(availabilityObservations.titleId, titleId),
        buildEligibilityCondition(providerIds, countryCode),
      ),
    )
    .limit(1);

  return (rows[0]?.count ?? 0) > 0;
}

/**
 * Looks up provider UUIDs from slugs.
 * Convenience helper for contexts where caller has slugs, not UUIDs.
 */
export async function getProviderIdsBySlugs(
  db: Db,
  slugs: string[],
): Promise<string[]> {
  if (slugs.length === 0) return [];
  const rows = await db
    .select({ id: providers.id })
    .from(providers)
    .where(and(inArray(providers.slug, slugs), eq(providers.active, true)));
  return rows.map((r) => r.id);
}
