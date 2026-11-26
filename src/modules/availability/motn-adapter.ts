/**
 * MovieOfTheNightAdapter — sole V1 implementation of AvailabilityAdapter.
 *
 * Uses the official `streaming-availability` TypeScript SDK.
 * Credentials and options come through AdapterConfig; the adapter never reads
 * env vars directly (testability invariant).
 *
 * API key is passed via AdapterConfig.options.apiKey (string).
 *
 * References:
 * - docs/DATA_SOURCE_FEASIBILITY.md §2.4 (pagination)
 * - SPEC FR-040 (bounded, idempotent, resumable)
 * - SPEC FR-041 (incremental refresh via /changes)
 */

import {
  Configuration,
  Client,
  ItemType,
  ChangeType,
  ShowType,
  SearchShowsByFiltersSeriesGranularityEnum,
  GetShowSeriesGranularityEnum,
} from "streaming-availability";
import type { Show } from "streaming-availability";

import type {
  AvailabilityAdapter,
  AvailabilityChange,
  AvailabilityObservation,
  AdapterConfig,
  Cursor,
  PageResult,
  ProviderSlug,
} from "./adapter";
import { UnsupportedOperationError, AdapterError } from "./adapter";
import { mapShowToCandidate } from "./motn-mapper";
import type { EnrichedCandidate } from "./motn-mapper";

// ── Types ────────────────────────────────────────────────────────────────────

interface MOTNOptions {
  /** Movie of the Night API key. */
  apiKey: string;
}

// ── Adapter ───────────────────────────────────────────────────────────────────

export class MovieOfTheNightAdapter implements AvailabilityAdapter {
  readonly name = "MovieOfTheNight";
  readonly source = "movie_of_the_night" as const;

  private readonly client: Client;
  private readonly motnCountry: string;
  private readonly config: AdapterConfig;

  /**
   * @param config      Adapter config (countryCode, providerMap, options.apiKey)
   * @param fetchImpl   Optional fetch implementation for testing (dependency injection).
   *                    When omitted, uses the global fetch provided by the runtime.
   */
  constructor(config: AdapterConfig, fetchImpl?: typeof fetch) {
    const opts = config.options as unknown as MOTNOptions;
    if (!opts.apiKey) {
      throw new AdapterError(
        "MovieOfTheNightAdapter requires options.apiKey",
        "movie_of_the_night",
      );
    }

    const configuration = new Configuration({
      apiKey: opts.apiKey,
      ...(fetchImpl ? { fetchApi: fetchImpl } : {}),
    });

    this.client = new Client(configuration);
    this.config = config;
    // MOTN uses lowercase country codes; we store uppercase in the DB
    this.motnCountry = config.countryCode.toLowerCase();
  }

  // ── Catalog enumeration ────────────────────────────────────────────────────

  /**
   * Returns one page of subscription-eligible titles for the given provider
   * in the configured country.
   *
   * - seriesGranularity=season: include season-level availability in a single call.
   * - Subscription filter applied by motn-mapper (defense in depth).
   * - Page size: ~20 for movies, ~15 for series with season granularity.
   */
  async enumerateCatalog(
    providerSlug: ProviderSlug,
    showType: "MOVIE" | "SERIES",
    cursor: Cursor,
  ): Promise<PageResult<EnrichedCandidate>> {
    const motnSlug = this.config.providerMap[providerSlug];
    if (!motnSlug) {
      throw new UnsupportedOperationError(
        `enumerateCatalog(${providerSlug})`,
        "movie_of_the_night",
      );
    }

    const checkedAt = new Date();

    try {
      const result = await this.client.showsApi.searchShowsByFilters({
        country: this.motnCountry,
        catalogs: [motnSlug],
        showType: showType === "MOVIE" ? ShowType.Movie : ShowType.Series,
        // season granularity to get season-level availability in one call
        seriesGranularity:
          showType === "SERIES"
            ? SearchShowsByFiltersSeriesGranularityEnum.Season
            : undefined,
        ...(cursor ? { cursor } : {}),
      });

      const candidates: EnrichedCandidate[] = result.shows
        .map((show: Show) => mapShowToCandidate(show, this.motnCountry, checkedAt))
        .filter((c): c is EnrichedCandidate => c !== null);

      return {
        items: candidates,
        nextCursor: result.nextCursor ?? null,
        hasMore: result.hasMore,
      };
    } catch (err) {
      throw new AdapterError(
        `enumerateCatalog failed for ${providerSlug}/${showType}: ${String(err)}`,
        "movie_of_the_night",
        err,
      );
    }
  }

  // ── Per-title lookup ───────────────────────────────────────────────────────

  /**
   * Returns all availability observations for a single title.
   * Returns [] when the title is not available on any V1 provider in the
   * configured country.
   */
  async fetchTitleAvailability(
    externalId: string,
    idType: "tmdb" | "imdb" | "motn",
  ): Promise<AvailabilityObservation[]> {
    // MOTN getShow accepts its own ID, IMDb ID, or TMDB ID
    // ID prefix convention: "tt..." = IMDb, "movie/..." or "tv/..." = TMDB
    const resolvedId =
      idType === "imdb" ? `tt${externalId.replace(/^tt/, "")}` : externalId;

    const checkedAt = new Date();

    try {
      const show = await this.client.showsApi.getShow({
        id: resolvedId,
        country: this.motnCountry,
        seriesGranularity: GetShowSeriesGranularityEnum.Season,
      });

      const candidate = mapShowToCandidate(show, this.motnCountry, checkedAt);
      return candidate?.observations ?? [];
    } catch (err) {
      // 404-equivalent: title not found — return empty, do not throw
      const msg = String(err);
      if (msg.includes("404") || msg.includes("not found")) return [];
      throw new AdapterError(
        `fetchTitleAvailability failed for ${idType}:${externalId}: ${msg}`,
        "movie_of_the_night",
        err,
      );
    }
  }

  /**
   * Fetches full title metadata AND availability observations for a single title.
   * Returns null when the title is not found (404).
   *
   * Used by the incremental refresh worker when processing ADDED change events
   * for titles not yet in our database — allows full metadata ingestion without
   * a separate catalog enumeration pass.
   *
   * Counts as one API request against the monthly budget.
   */
  async fetchTitleFull(motnId: string): Promise<import("./motn-mapper").EnrichedCandidate | null> {
    const checkedAt = new Date();
    try {
      const show = await this.client.showsApi.getShow({
        id: motnId,
        country: this.motnCountry,
        seriesGranularity: GetShowSeriesGranularityEnum.Season,
      });
      return mapShowToCandidate(show, this.motnCountry, checkedAt);
    } catch (err) {
      const msg = String(err);
      if (msg.includes("404") || msg.includes("not found")) return null;
      throw new AdapterError(
        `fetchTitleFull failed for motnId:${motnId}: ${msg}`,
        "movie_of_the_night",
        err,
      );
    }
  }

  // ── Incremental refresh ────────────────────────────────────────────────────

  /**
   * Returns change events since `since` (Unix timestamp).
   * Maps MOTN ChangeType.New + ChangeType.Removed + ChangeType.Expiring to our
   * AvailabilityChange type.
   *
   * @param changeTypeFilter - Which MOTN change type to query. MOTN /changes
   *   supports one type per call; call three times for a full refresh
   *   (new, removed, expiring). Defaults to "new".
   */
  async fetchChanges(
    providerSlug: ProviderSlug,
    since: number,
    cursor: Cursor,
    changeTypeFilter: "new" | "removed" | "expiring" = "new",
  ): Promise<PageResult<AvailabilityChange>> {
    const motnSlug = this.config.providerMap[providerSlug];
    if (!motnSlug) {
      throw new UnsupportedOperationError(
        `fetchChanges(${providerSlug})`,
        "movie_of_the_night",
      );
    }

    try {
      const motnChangeType =
        changeTypeFilter === "removed"
          ? ChangeType.Removed
          : changeTypeFilter === "expiring"
            ? ChangeType.Expiring
            : ChangeType.New;

      const result = await this.client.changesApi.getChanges({
        country: this.motnCountry,
        catalogs: [motnSlug],
        changeType: motnChangeType,
        itemType: ItemType.Show,
        from: since,
        ...(cursor ? { cursor } : {}),
      });

      const changes: AvailabilityChange[] = result.changes.map((c) => ({
        changeType:
          c.changeType === ChangeType.New
            ? "ADDED"
            : c.changeType === ChangeType.Removed
              ? "REMOVED"
              : c.changeType === ChangeType.Expiring
                ? "EXPIRING"
                : "UPDATED",
        providerSlug: providerSlug,
        externalIds: { motnId: c.showId },
        timestamp: c.timestamp ?? 0,
      }));

      return {
        items: changes,
        nextCursor: result.nextCursor ?? null,
        hasMore: result.hasMore,
      };
    } catch (err) {
      throw new AdapterError(
        `fetchChanges failed for ${providerSlug}: ${String(err)}`,
        "movie_of_the_night",
        err,
      );
    }
  }
}
