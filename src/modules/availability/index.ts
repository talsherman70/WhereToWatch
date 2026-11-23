/**
 * availability module
 *
 * Owns the AvailabilityAdapter interface, MovieOfTheNightAdapter (v1 sole adapter),
 * MOTN response mapping, and freshness helpers.
 *
 * Business rules:
 * - Only SUBSCRIPTION offer types qualify a title as eligible (FR-012)
 * - Season availability is never inferred from series-level data (FR-014)
 * - Every observation must carry source, checkedAt, and rawReference (FR-044)
 * - season_number = MOTN seasons array index + 1 (SPEC §7 invariant)
 * - Image URL expiry (6–12 months) must be tracked in the DB (feasibility §2.7)
 */

export type {
  AvailabilityAdapter,
  AvailabilityObservation,
  TitleCandidate,
  AdapterConfig,
  Cursor,
  PageResult,
  AvailabilityChange,
  AvailabilitySource,
  OfferType,
  AvailabilityStatus,
  AvailabilityScope,
  ProviderSlug,
  CountryCode,
} from "./adapter";
export { AdapterError, UnsupportedOperationError } from "./adapter";

export { MovieOfTheNightAdapter } from "./motn-adapter";

export type { EnrichedCandidate, ShowExtended } from "./motn-mapper";
export { mapShowToCandidate, mapStreamingOption, mapSeasonOptions } from "./motn-mapper";

export {
  computeValidUntil,
  extractPosterExpiry,
  isWithinTtl,
  DEFAULT_AVAILABILITY_TTL_DAYS,
} from "./freshness";
