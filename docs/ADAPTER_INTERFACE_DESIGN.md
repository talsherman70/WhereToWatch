# Availability Adapter Interface Design

**Milestone:** 0 (design contract — no implementation yet) | **Date:** 2026-11-15 | **Updated:** 2026-11-16
**Status:** PENDING USER ACCEPTANCE — governs Milestone 2 implementation

This document defines the TypeScript interface contract for the availability adapter
architecture for v1. It is authoritative for Milestone 2 implementation.
No production code lives here; Milestone 2 will implement these interfaces and write the
accompanying unit tests.

---

## 1. Motivation

**V1 uses a single data source** covering the four initial providers in Israel:

| Source | Providers | Country | Status |
|---|---|---|---|
| Movie of the Night API | Netflix, Prime Video, Apple TV+, Max (HBO Max) | IL — confirmed | **V1 — sole adapter** |
| TMDB Watch Providers API | Disney+ only | IL — confirmed (ID 337) | **Deferred to v2** |

The adapter interface is designed to accommodate multiple sources so that:
- Business logic (eligibility, staleness, search) never imports source-specific code.
- Sources are replaceable without touching search, browse, or recommendation modules.
- Provenance fields are enforced at the type level, not by convention.
- Tests can use fixture-based fake adapters without hitting live APIs.
- Disney+ and other providers can be added in v2 without interface changes.

**MOTN also provides all required title metadata** (title, synopsis, genres, images, cast, rating, runtime, IMDb/TMDB IDs) — no separate metadata adapter is needed for v1. See `DATA_SOURCE_FEASIBILITY.md §2.11` for the full metadata coverage investigation.

---

## 2. Core value types

These types are shared across all adapters. They map directly to the `availability_observations`
database table (see SPEC §7).

```typescript
/** ISO 3166-1 alpha-2 country code. */
type CountryCode = string;

/**
 * Internal provider slug. Must match the `providers.slug` column.
 * "disney" is included as a type to keep the interface forward-compatible with v2,
 * but the Disney+ row in the `providers` table should have `active = false` until v2.
 */
type ProviderSlug = "netflix" | "prime" | "apple" | "hbo" | "disney";

/**
 * Which data source produced this observation.
 * V1: only "movie_of_the_night" is used.
 * "tmdb_watch_providers" is reserved for the v2 Disney+ adapter.
 * Extend the union when adding new adapters; do not use free-form strings.
 */
type AvailabilitySource =
  | "movie_of_the_night"
  | "tmdb_watch_providers"; // deferred — v2 Disney+ only

/** Offer type — only SUBSCRIPTION qualifies a title as eligible. */
type OfferType = "SUBSCRIPTION" | "RENT" | "BUY" | "FREE" | "UNKNOWN";

/**
 * Verification status of an availability observation.
 *
 * VERIFIED   — freshly confirmed by the source within the current TTL.
 * STALE      — previously verified, TTL expired; show with warning + checked_at.
 * UNVERIFIED — never confirmed; must NOT appear in eligible results.
 * UNAVAILABLE— source explicitly reports title is not available.
 */
type AvailabilityStatus = "VERIFIED" | "STALE" | "UNVERIFIED" | "UNAVAILABLE";

/**
 * Scope of the availability observation.
 * TITLE  — entire movie or series (SPEC FR-014: season availability must not be inferred).
 * SEASON — a specific season number (only valid when seasonNumber is set).
 */
type AvailabilityScope = "TITLE" | "SEASON";
```

---

## 3. AvailabilityObservation

This is the normalised output of every adapter call. It maps 1-to-1 with a row in
`availability_observations` and carries all provenance fields required by FR-011, FR-044.

```typescript
interface AvailabilityObservation {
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
  offerType:   OfferType;
  scope:       AvailabilityScope;

  // ── Verification ────────────────────────────────────────────────────────────
  status:    AvailabilityStatus;
  /** UTC timestamp when the source was queried. Always set by the adapter. */
  checkedAt: Date;
  /**
   * UTC timestamp after which this observation should transition to STALE.
   * Computed by the adapter from source-specific TTL rules; nullable if unknown.
   */
  validUntil: Date | null;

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
   * Example: TMDB watch page or the provider's own search page.
   * SPEC FR-015: label this clearly as a provider search link, not a Watch Now link.
   */
  fallbackLink: string | null;

  // ── Tier / ambiguity (FR-016) ────────────────────────────────────────────────
  /**
   * Free-text note on tier uncertainty, e.g. "TMDB does not distinguish subscription tiers".
   * Surfaced to the user in the title detail availability section.
   */
  tierNote: string | null;
}
```

---

## 4. TitleCandidate

A lightweight title record returned during catalog enumeration. The ingestion job uses
this to upsert titles before writing `AvailabilityObservation` rows.

```typescript
interface TitleCandidate {
  // ── Identity ────────────────────────────────────────────────────────────────
  externalIds: {
    imdbId?: string;
    tmdbId?: string;
    motnId?: string;
  };
  type: "MOVIE" | "SERIES";

  // ── Metadata (best-effort from the availability source) ──────────────────────
  title:        string;
  originalTitle?: string;
  releaseYear?: number;        // movie
  firstAirYear?: number;       // series

  // ── Availability ─────────────────────────────────────────────────────────────
  /**
   * Availability observations extracted from the same API response.
   * The ingestion job writes these after the title is upserted.
   * Always includes at least one SUBSCRIPTION observation; may include SEASON-scoped
   * observations when the source provides season-level data.
   */
  observations: AvailabilityObservation[];
}
```

---

## 5. AvailabilityAdapter interface

```typescript
/**
 * Configuration passed to each adapter at construction.
 * Adapters must not read environment variables directly — all credentials and
 * settings come through this object so tests can inject fakes.
 */
interface AdapterConfig {
  /** ISO 3166-1 alpha-2 country code this adapter instance is scoped to. */
  countryCode: CountryCode;
  /**
   * Map of provider slugs this adapter is responsible for.
   * Key: canonical ProviderSlug. Value: adapter-internal identifier (e.g. TMDB provider ID).
   * Keeping this in config (not hardcoded) satisfies the requirement to swap sources
   * without code changes.
   */
  providerMap: Partial<Record<ProviderSlug, string>>;
  /** Source-specific credentials and tuning. Adapters define their own subtypes. */
  options: Record<string, unknown>;
}

/**
 * Pagination cursor. Adapters return this opaque value; callers pass it back unchanged.
 * Null means "start from the beginning" or "no more pages".
 */
type Cursor = string | null;

interface PageResult<T> {
  items:      T[];
  nextCursor: Cursor;
  hasMore:    boolean;
}

/**
 * Change event from an incremental sync endpoint.
 * Enough information for the ingestion job to decide whether to re-fetch full details.
 */
interface AvailabilityChange {
  changeType:   "ADDED" | "REMOVED" | "UPDATED" | "EXPIRING";
  providerSlug: ProviderSlug;
  externalIds:  { imdbId?: string; tmdbId?: string; motnId?: string };
  /** When the change took effect or will take effect (Unix timestamp). */
  timestamp:    number;
}

/**
 * Primary adapter interface. Implementations must be stateless per call;
 * all configuration is provided at construction via AdapterConfig.
 */
interface AvailabilityAdapter {
  /** Human-readable name, used in log messages and source provenance fields. */
  readonly name: string;
  /** The AvailabilitySource tag this adapter writes on every observation. */
  readonly source: AvailabilitySource;

  // ── Catalog enumeration ──────────────────────────────────────────────────────

  /**
   * Returns one page of titles available on the given provider in the configured country.
   * Only titles with at least one SUBSCRIPTION offer should be returned.
   * Adapters that cannot enumerate (e.g. per-title-only sources) should throw
   * UnsupportedOperationError with an explanatory message.
   *
   * SPEC FR-040: bounded, idempotent, resumable.
   */
  enumerateCatalog(
    providerSlug: ProviderSlug,
    showType: "MOVIE" | "SERIES",
    cursor: Cursor
  ): Promise<PageResult<TitleCandidate>>;

  // ── Per-title lookup ─────────────────────────────────────────────────────────

  /**
   * Returns all availability observations for a single title in the configured country.
   * Used for targeted refresh and for per-title Disney+ checks during validation.
   *
   * Returns an empty array (not an error) when the title is not available.
   * Season-level observations must be derived from actual season data —
   * never inferred from series-level availability (SPEC FR-014).
   *
   * @param externalId - adapter-specific ID (e.g. TMDB ID, MOTN ID, IMDb ID)
   * @param idType     - which ID type is being passed
   */
  fetchTitleAvailability(
    externalId: string,
    idType: "tmdb" | "imdb" | "motn"
  ): Promise<AvailabilityObservation[]>;

  // ── Incremental refresh ──────────────────────────────────────────────────────

  /**
   * Returns change events since `since` (Unix timestamp).
   * Used by the refresh scheduler to discover additions, removals, and expirations
   * without re-fetching the entire catalog.
   *
   * Adapters that do not support change feeds should throw UnsupportedOperationError.
   * The ingestion job falls back to full re-enumeration in that case.
   *
   * SPEC FR-041: refresh asynchronously; do not call on every user request.
   */
  fetchChanges(
    providerSlug: ProviderSlug,
    since: number,
    cursor: Cursor
  ): Promise<PageResult<AvailabilityChange>>;
}
```

---

## 6. Adapter implementations (design intent — not yet coded)

### 6.1 MovieOfTheNightAdapter — sole v1 adapter

| Method | Implementation notes |
|---|---|
| `enumerateCatalog` | `searchShowsByFilters({ country, catalogs: [slug] })` with cursor pagination. **Filter returned `streamingOptions[country]` to `type === "subscription"` client-side** (mandatory; especially important for Apple TV+ where MOTN returns a mix of subscription and rent/buy). Write one `TITLE`-scoped observation per subscription option. Write additional `SEASON`-scoped observations when `seriesGranularity: "season"` returns per-season data with subscription options. |
| `fetchTitleAvailability` | `getShow({ id, country, seriesGranularity: "season" })`. Same subscription filter and season extraction. |
| `fetchChanges` | `getChanges({ country, catalogs: [slug], changeType, itemType: "show", from: since })`. Map `ChangeType.New` → `ADDED`, `Removed` → `REMOVED`, `Updated` → `UPDATED`, `Expiring` → `EXPIRING`. |
| `deepLink` | `streamingOption.link` (always populated per SDK model; guaranteed non-null). |
| `fallbackLink` | Not needed — `link` is guaranteed. Set to `null`. |
| `validUntil` | Derived from `streamingOption.expiresOn` (Unix timestamp from API). Set to `null` when `expiresOn` is absent. |
| `providerMap` default | `{ netflix: "netflix", prime: "prime", apple: "apple", hbo: "hbo" }` |

**Season inference rule:** An observation with `scope: "SEASON"` is only written when `season.streamingOptions[country]` contains at least one subscription option. If the season array is present but no season has IL subscription options, write only a `TITLE`-scoped observation with `tierNote: "Season-level availability not confirmed for this title"`.

**Season number derivation (known gap):** The MOTN `Season` type does not include an explicit `seasonNumber` field. Derive it from array position: `seasonNumber = seasons.indexOf(season) + 1`. Validate this assumption in fixture tests against known series. Document the assumption in the ingestion job and log any discrepancies.

**Metadata extraction (same API call as availability):** The `Show` object returned by `searchShowsByFilters` and `getShow` includes all metadata fields needed for the `titles` table: `title`, `originalTitle`, `overview`, `genres`, `releaseYear`/`firstAirYear`/`lastAirYear`, `runtime`, `seasonCount`, `episodeCount`, `cast`, `directors`/`creators`, `rating`, `imageSet` (poster + backdrop at multiple sizes), `imdbId`, `tmdbId`. No separate metadata API call is required.

### 6.2 TMDBWatchProviderAdapter — DEFERRED TO V2

**This adapter is not implemented in v1.** It is designed here to confirm the `AvailabilityAdapter` interface is sufficient for Disney+ and to preserve the design for v2 without requiring interface changes.

**V2 prerequisite:** Before this adapter is used in production, run `scripts/m0-verify-disney-tmdb.ts` to validate Disney+ IL coverage (≥4 of 5 known titles must confirm provider ID 337 in `IL.flatrate[]`).

| Method | V2 implementation notes |
|---|---|
| `enumerateCatalog` | TMDB Discover: `GET /3/discover/movie?watch_region=il&with_watch_providers=337&with_watch_monetization_types=flatrate`, paginated. For series, same with `/3/discover/tv`. Write one `TITLE`-scoped `SUBSCRIPTION` observation per title. |
| `fetchTitleAvailability` | `GET /3/movie/{tmdbId}/watch/providers` or `/3/tv/{tmdbId}/watch/providers`. Check `IL.flatrate[]` for provider ID 337. For series, additionally call `/3/tv/{id}/season/{n}/watch/providers` per known season. `SEASON`-scoped observation **only** when season endpoint confirms Disney+ in `IL.flatrate[]`. **Never infer season availability from series-level result.** |
| `fetchChanges` | TMDB has no change feed. Throw `UnsupportedOperationError`. Ingestion job falls back to full re-enumeration on TTL expiry. |
| `deepLink` | Always `null` — TMDB does not provide direct streaming service deep links. |
| `fallbackLink` | `IL.link` from TMDB watch provider response (TMDB watch page). If absent: `"https://www.disneyplus.com"`. Label as "Search on Disney+" — never "Watch Now". |
| `tierNote` | `"Availability sourced from TMDB/JustWatch. Direct Disney+ link unavailable; subscription tier not verified."` |
| `providerMap` default | `{ disney: "337" }` (TMDB provider ID for Disney Plus) |
| Attribution in UI | JustWatch attribution **must** appear wherever this adapter's data is displayed. |

**Season inference rule (strict):** Series-level `IL.flatrate[]` must **never** produce `SEASON`-scoped observations. Only a positive season-endpoint result may do so.

### 6.3 Shared behaviour required from both adapters

- Every observation must set `source`, `checkedAt` = `new Date()`, and a non-null `rawReference`.
- Adapters must validate upstream responses with Zod (or equivalent) before mapping — never trust raw API shapes at the business-logic boundary.
- On upstream error, throw a typed `AdapterError` (wrapping the cause) rather than returning empty results — the ingestion job must distinguish "not available" from "source unreachable".
- Adapters are stateless; any retry/backoff lives in the ingestion job layer.

---

## 7. Provider mapping configuration

The `providerMap` in `AdapterConfig` decouples provider slugs from source-internal IDs.
A configuration file (e.g. `config/providers.ts`) will contain:

```typescript
// config/providers.ts (design intent — not yet coded)
// V1: only movieOfTheNight is active. tmdbWatchProviders is commented out pending v2.
export const ADAPTER_CONFIG = {
  movieOfTheNight: {
    countryCode: "il",
    providerMap: {
      netflix: "netflix",
      prime:   "prime",
      apple:   "apple",
      hbo:     "hbo",
      // disney: not covered by MOTN IL — deferred to v2
    },
    options: {
      // apiKey injected from env at runtime — never hardcoded
    },
  },

  // V2: uncomment when Disney+ is added.
  // Prerequisites: run scripts/m0-verify-disney-tmdb.ts; ≥4/5 titles must pass.
  // tmdbWatchProviders: {
  //   countryCode: "il",
  //   providerMap: {
  //     disney: "337",   // TMDB provider ID for Disney Plus
  //   },
  //   options: {
  //     // apiKey injected from env at runtime — never hardcoded
  //   },
  // },
} as const;
```

To add Disney+ in v2: uncomment `tmdbWatchProviders`, implement `TMDBWatchProviderAdapter`,
and add `disney` to the active provider list. No changes to eligibility query, search,
browse, or recommendation modules are required.

---

## 8. Disney+ title-level validation — DEFERRED TO V2

Disney+ is deferred to v2 (see `DATA_SOURCE_FEASIBILITY.md §2A`). This validation is
**not required for Milestone 0 or Milestone 1**.

Before `TMDBWatchProviderAdapter` is used in a v2 production ingest:

1. Run `scripts/m0-verify-disney-tmdb.ts` with a valid TMDB API key.
2. Verify that ≥4 of 5 known Disney+ IL titles confirm provider ID 337 in `IL.flatrate[]`.
3. Confirm `fetchTitleAvailability` returns an empty array (not an error) for titles NOT on Disney+ IL.
4. Confirm no `SEASON`-scoped observation is produced from series-level data.

Suggested test titles:
- *Inside Out 2* (movie, TMDB ID 1022789)
- *Andor* (series, TMDB ID 83867)
- *Ahsoka* (series, TMDB ID 114479)
- *The Full Monty* (series, TMDB ID 54806)
- *A Quiet Place: Day One* (movie, TMDB ID 762441)

If fewer than 4 of 5 pass, all Disney+ observations must be flagged `UNVERIFIED` until the
gap is investigated.

---

## 9. Error types (design intent)

```typescript
class AdapterError extends Error {
  constructor(
    message: string,
    public readonly source: AvailabilitySource,
    public readonly cause?: unknown
  ) { super(message); this.name = "AdapterError"; }
}

class UnsupportedOperationError extends AdapterError {
  constructor(operation: string, source: AvailabilitySource) {
    super(`Operation "${operation}" not supported by ${source}`, source);
    this.name = "UnsupportedOperationError";
  }
}
```

---

## 10. Testing contract

**V1 (`MovieOfTheNightAdapter`) must ship with:**

| Test type | Coverage required |
|---|---|
| Unit: fixture-based | `enumerateCatalog`, `fetchTitleAvailability`, `fetchChanges` using saved API fixtures (no live calls). |
| Unit: subscription filter | Titles with only rent/buy options must not appear in enumeration output. Apple TV+ fixture with mixed offer types is a mandatory test case. |
| Unit: season number derivation | Season number = `index + 1`; validate against fixture with known seasons. |
| Unit: season inference guard | Series-level observation must never produce SEASON-scoped observations unless `season.streamingOptions[country]` contains a subscription option. |
| Unit: deep link | `deepLink` is always non-null (MOTN `link` is guaranteed by SDK); `fallbackLink` is always `null`. |
| Unit: validUntil mapping | `streamingOption.expiresOn` → `validUntil` (Date); absent `expiresOn` → `null`. |
| Unit: error propagation | Source API errors become typed `AdapterError`; empty catalog returns `[]`, not an error. |
| Unit: metadata extraction | Title, overview, genres, imageSet, runtime, etc. are correctly mapped from `Show` to `TitleCandidate`. |
| Integration: real fixtures | Saved fixtures from CHECK 2–5 (`scripts/fixtures/`) serve as integration test inputs. |

**V2 (`TMDBWatchProviderAdapter`) tests: deferred.** See §8 for prerequisites.

No live API calls in CI. All fixtures committed to `scripts/fixtures/` (redacted of credentials).

---

*Design produced by Claude Code on 2026-11-15 for Milestone 0 of Streaming Discovery.*
*Updated 2026-11-16: Disney+ deferred to v2; TMDB adapter marked deferred; MOTN confirmed as sole v1 adapter; season number derivation documented; metadata extraction added to adapter notes; testing contract updated; config updated.*
*Governs Milestone 2 (`availability` module) implementation.*
