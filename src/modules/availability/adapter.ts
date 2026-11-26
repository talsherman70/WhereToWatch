/**
 * AvailabilityAdapter interface contract.
 *
 * V1: sole implementation is MovieOfTheNightAdapter (not yet coded — Milestone 2).
 * V2: TMDBWatchProviderAdapter for Disney+ (deferred).
 *
 * This file defines types only. No runtime logic lives here.
 * See docs/ADAPTER_INTERFACE_DESIGN.md for full design rationale.
 */

// ── Core value types ────────────────────────────────────────────────────────

/** ISO 3166-1 alpha-2 country code. */
export type CountryCode = string;

/**
 * Internal provider slug. Must match the `providers.slug` column.
 * "disney" is included for forward-compatibility with v2 but the providers row
 * should have `active = false` until v2 implementation.
 */
export type ProviderSlug = "netflix" | "prime" | "apple" | "hbo" | "disney";

/**
 * Which data source produced this observation.
 * V1: only "movie_of_the_night" is used.
 * "tmdb_watch_providers" is reserved for the v2 Disney+ adapter.
 */
export type AvailabilitySource = "movie_of_the_night" | "tmdb_watch_providers";

/** Offer type — only SUBSCRIPTION qualifies a title as eligible. */
export type OfferType = "SUBSCRIPTION" | "RENT" | "BUY" | "FREE" | "UNKNOWN";

/**
 * Verification status of an availability observation.
 *
 * VERIFIED   — freshly confirmed by the source within the current TTL.
 * STALE      — previously verified, TTL expired; show with warning + checked_at.
 * UNVERIFIED — never confirmed; must NOT appear in eligible results.
 * UNAVAILABLE— source explicitly reports title is not available.
 */
export type AvailabilityStatus = "VERIFIED" | "STALE" | "UNVERIFIED" | "UNAVAILABLE";

/**
 * Scope of the availability observation.
 * TITLE  — entire movie or series (FR-014: season availability must not be inferred).
 * SEASON — a specific season number (only valid when seasonNumber is set).
 */
export type AvailabilityScope = "TITLE" | "SEASON";

// ── AvailabilityObservation ─────────────────────────────────────────────────

/**
 * Normalised output of every adapter call. Maps 1-to-1 with a row in
 * availability_observations and carries all provenance fields required by
 * FR-011 and FR-044.
 */
export interface AvailabilityObservation {
  // ── Identity ────────────────────────────────────────────────────────────────
  /** Internal title ID (UUID). Set by the ingestion job after title upsert. */
  titleId: string;
  /** Season number. Required when scope === "SEASON"; null otherwise. */
  seasonNumber: number | null;
  /** Provider this observation applies to. */
  providerSlug: ProviderSlug;
  /** Country this observation applies to. */
  countryCode: CountryCode;

  // ── Offer ───────────────────────────────────────────────────────────────────
  offerType: OfferType;
  scope: AvailabilityScope;

  // ── Verification ────────────────────────────────────────────────────────────
  status: AvailabilityStatus;
  /** UTC timestamp when the source was queried. Always set by the adapter. */
  checkedAt: Date;
  /**
   * UTC timestamp after which this observation should transition to STALE.
   * Computed by the adapter from source-specific TTL rules; nullable if unknown.
   */
  validUntil: Date | null;
  /**
   * true only when the data source provided an explicit license expiration
   * (e.g., MOTN expiresOn > 0). false for synthetic TTL fallbacks.
   * Callers should pass null to computeConfidence when this is false.
   */
  explicitExpiry: boolean;

  // ── Provenance (FR-044) ──────────────────────────────────────────────────────
  source: AvailabilitySource;
  /**
   * Opaque reference to the source record — e.g. TMDB title ID, MOTN show ID.
   * Used for deduplication and debugging. Never exposed to end users.
   */
  rawReference: string;
  /**
   * External IDs from the source, used for cross-source title deduplication.
   * At least one of imdbId or tmdbId should be set when the source provides it.
   */
  externalIds: {
    imdbId?: string;
    tmdbId?: string;
    motnId?: string;
  };

  // ── Links (FR-015) ───────────────────────────────────────────────────────────
  /**
   * Direct deep link to the title on the streaming service.
   * Null when the source does not supply a verified direct link.
   * SPEC FR-015: display only when non-null and source-verified.
   */
  deepLink: string | null;
  /**
   * Fallback link shown when deepLink is null.
   * Must be a stable, provider-approved URL pattern — not a fabricated link.
   * SPEC FR-015: label this clearly as a provider search link, not a Watch Now link.
   */
  fallbackLink: string | null;

  // ── Tier / ambiguity (FR-016) ────────────────────────────────────────────────
  /**
   * Free-text note on tier uncertainty.
   * Surfaced to the user in the title detail availability section.
   */
  tierNote: string | null;
}

// ── TitleCandidate ──────────────────────────────────────────────────────────

/**
 * Lightweight title record returned during catalog enumeration.
 * The ingestion job uses this to upsert titles before writing
 * AvailabilityObservation rows.
 */
export interface TitleCandidate {
  // ── Identity ────────────────────────────────────────────────────────────────
  externalIds: {
    imdbId?: string;
    tmdbId?: string;
    motnId?: string;
  };
  type: "MOVIE" | "SERIES";

  // ── Metadata (best-effort from the availability source) ──────────────────────
  title: string;
  originalTitle?: string;
  releaseYear?: number; // movie
  firstAirYear?: number; // series

  // ── Availability ─────────────────────────────────────────────────────────────
  /**
   * Availability observations extracted from the same API response.
   * The ingestion job writes these after the title is upserted.
   * Always includes at least one SUBSCRIPTION observation; may include SEASON-scoped
   * observations when the source provides season-level data.
   */
  observations: AvailabilityObservation[];
}

// ── Adapter config and pagination types ────────────────────────────────────

/**
 * Configuration passed to each adapter at construction.
 * Adapters must not read environment variables directly — all credentials and
 * settings come through this object so tests can inject fakes.
 */
export interface AdapterConfig {
  /** ISO 3166-1 alpha-2 country code this adapter instance is scoped to. */
  countryCode: CountryCode;
  /**
   * Map of provider slugs this adapter is responsible for.
   * Key: canonical ProviderSlug. Value: adapter-internal identifier (e.g. TMDB provider ID).
   */
  providerMap: Partial<Record<ProviderSlug, string>>;
  /** Source-specific credentials and tuning. Adapters define their own subtypes. */
  options: Record<string, unknown>;
}

/**
 * Pagination cursor. Adapters return this opaque value; callers pass it back unchanged.
 * Null means "start from the beginning" or "no more pages".
 */
export type Cursor = string | null;

export interface PageResult<T> {
  items: T[];
  nextCursor: Cursor;
  hasMore: boolean;
}

/**
 * Change event from an incremental sync endpoint.
 * Enough information for the ingestion job to decide whether to re-fetch full details.
 */
export interface AvailabilityChange {
  changeType: "ADDED" | "REMOVED" | "UPDATED" | "EXPIRING";
  providerSlug: ProviderSlug;
  externalIds: { imdbId?: string; tmdbId?: string; motnId?: string };
  /** When the change took effect or will take effect (Unix timestamp). */
  timestamp: number;
}

// ── AvailabilityAdapter interface ───────────────────────────────────────────

/**
 * Primary adapter interface. Implementations must be stateless per call;
 * all configuration is provided at construction via AdapterConfig.
 */
export interface AvailabilityAdapter {
  /** Human-readable name, used in log messages and source provenance fields. */
  readonly name: string;
  /** The AvailabilitySource tag this adapter writes on every observation. */
  readonly source: AvailabilitySource;

  // ── Catalog enumeration ──────────────────────────────────────────────────────

  /**
   * Returns one page of titles available on the given provider in the configured country.
   * Only titles with at least one SUBSCRIPTION offer should be returned.
   * Adapters that cannot enumerate should throw UnsupportedOperationError.
   *
   * SPEC FR-040: bounded, idempotent, resumable.
   */
  enumerateCatalog(
    providerSlug: ProviderSlug,
    showType: "MOVIE" | "SERIES",
    cursor: Cursor,
  ): Promise<PageResult<TitleCandidate>>;

  // ── Per-title lookup ─────────────────────────────────────────────────────────

  /**
   * Returns all availability observations for a single title in the configured country.
   * Returns an empty array (not an error) when the title is not available.
   * Season-level observations must be derived from actual season data —
   * never inferred from series-level availability (SPEC FR-014).
   *
   * @param externalId - adapter-specific ID (e.g. TMDB ID, MOTN ID, IMDb ID)
   * @param idType     - which ID type is being passed
   */
  fetchTitleAvailability(
    externalId: string,
    idType: "tmdb" | "imdb" | "motn",
  ): Promise<AvailabilityObservation[]>;

  // ── Incremental refresh ──────────────────────────────────────────────────────

  /**
   * Returns change events since `since` (Unix timestamp).
   * Adapters that do not support change feeds should throw UnsupportedOperationError.
   *
   * SPEC FR-041: refresh asynchronously; do not call on every user request.
   */
  fetchChanges(
    providerSlug: ProviderSlug,
    since: number,
    cursor: Cursor,
  ): Promise<PageResult<AvailabilityChange>>;
}

// ── Error types ──────────────────────────────────────────────────────────────

export class AdapterError extends Error {
  constructor(
    message: string,
    public readonly source: AvailabilitySource,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "AdapterError";
  }
}

export class UnsupportedOperationError extends AdapterError {
  constructor(operation: string, source: AvailabilitySource) {
    super(`Operation "${operation}" not supported by ${source}`, source);
    this.name = "UnsupportedOperationError";
  }
}
