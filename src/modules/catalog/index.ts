/**
 * catalog module
 *
 * Owns the titles, genres, seasons, external_title_ids, and title_genres tables.
 * Provides browse, title detail, genre-filter queries, eligibility checks, and
 * idempotent upsert helpers.
 *
 * Business rules:
 * - Every browse/detail result must pass the availability eligibility filter (FR-012)
 * - Series-level availability must never imply per-season availability (FR-014)
 * - Stale results may appear only with explicit warning and last-checked timestamp (FR-012)
 * - Title detail must surface provider, scope, freshness, and tier ambiguity (FR-016)
 */

export {
  isSubscriptionEligible,
  buildEligibilityCondition,
  getEligibleTitleIds,
  isTitleEligible,
  getProviderIdsBySlugs,
  ELIGIBLE_STATUSES,
} from "./eligibility";
export type { ObservationLike, EligibleStatus } from "./eligibility";

export {
  upsertTitle,
  upsertAvailabilityObservation,
  buildProviderIdMap,
  getTitleIdByExternalId,
  markProviderObservationsUnavailable,
} from "./upsert";
