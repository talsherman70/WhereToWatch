/**
 * Maps MOTN SDK types → our adapter types (TitleCandidate / AvailabilityObservation).
 *
 * Pure functions — no I/O. All business-rule filtering (subscription-only,
 * V1 providers only, season index → number) happens here.
 *
 * Key invariants enforced here:
 * - Only SUBSCRIPTION offer types reach the output (defense in depth — FR-012).
 * - Only V1 provider slugs are written as observations.
 * - season_number = array_index + 1 (SPEC §7, feasibility §2.11).
 * - countryCode is normalised to uppercase for DB storage.
 */

import type { Show, Season, StreamingOption } from "streaming-availability";
import { StreamingOptionType } from "streaming-availability";

import type {
  TitleCandidate,
  AvailabilityObservation,
  OfferType,
  ProviderSlug,
} from "./adapter";
import { computeValidUntil, extractPosterExpiry } from "./freshness";
import { V1_PROVIDER_SLUGS } from "../../config/providers";
import type { V1ProviderSlug } from "../../config/providers";

// ── Extended metadata beyond TitleCandidate ──────────────────────────────────

/** Full MOTN-sourced metadata needed for the titles table upsert. */
export interface ShowExtended {
  synopsis: string;
  genres: Array<{ slug: string; name: string }>;
  posterUrl: string | null;
  posterUrlExpiresAt: Date | null;
  backdropUrl: string | null;
  rating: number | null;
  seasonCount: number | null;
  episodeCount: number | null;
  runtime: number | null;
  lastAirYear: number | null;
}

/** TitleCandidate augmented with full MOTN metadata for the ingestion upsert. */
export interface EnrichedCandidate extends TitleCandidate {
  _motn: ShowExtended;
}

// ── Internal helpers ─────────────────────────────────────────────────────────

function mapOfferType(motnType: string): OfferType {
  switch (motnType) {
    case StreamingOptionType.Subscription:
      return "SUBSCRIPTION";
    case StreamingOptionType.Rent:
      return "RENT";
    case StreamingOptionType.Buy:
      return "BUY";
    case StreamingOptionType.Free:
      return "FREE";
    default:
      return "UNKNOWN";
  }
}

function isV1Provider(slug: string): slug is V1ProviderSlug {
  return (V1_PROVIDER_SLUGS as readonly string[]).includes(slug);
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Map a single MOTN StreamingOption to an AvailabilityObservation.
 *
 * Returns null for non-V1 providers or non-SUBSCRIPTION offers — both are
 * applied here as a defense-in-depth layer (eligibility query also filters).
 *
 * @param titleId - UUID of the already-upserted title row; pass empty string ""
 *   as a sentinel when the title has not been upserted yet.
 */
export function mapStreamingOption(
  option: StreamingOption,
  titleId: string,
  motnCountry: string,
  checkedAt: Date,
  motnShowId: string,
  seasonNumber: number | null = null,
): AvailabilityObservation | null {
  const slug = option.service.id;
  if (!isV1Provider(slug)) return null;
  if (option.type !== StreamingOptionType.Subscription) return null;

  const tierNote = option.addon ? `Add-on required: ${option.addon.id}` : null;
  const explicitExpiry = option.expiresOn != null && option.expiresOn > 0;

  return {
    titleId,
    seasonNumber,
    providerSlug: slug as ProviderSlug,
    countryCode: motnCountry.toUpperCase(),
    offerType: mapOfferType(option.type),
    scope: seasonNumber !== null ? "SEASON" : "TITLE",
    status: "VERIFIED",
    checkedAt,
    validUntil: computeValidUntil(option.expiresOn, checkedAt),
    explicitExpiry,
    source: "movie_of_the_night",
    rawReference: JSON.stringify({
      motnShowId,
      service: slug,
      optionType: option.type,
    }),
    externalIds: {},
    deepLink: option.link,
    fallbackLink: null,
    tierNote,
  };
}

/**
 * Map a MOTN Season object to season-scoped AvailabilityObservations.
 *
 * seasonNumber = arrayIndex + 1  (SPEC §7 invariant).
 * Season-level availability must NOT be inferred from series-level (FR-014).
 */
export function mapSeasonOptions(
  season: Season,
  seasonIndex: number,
  titleId: string,
  motnCountry: string,
  checkedAt: Date,
  motnShowId: string,
): AvailabilityObservation[] {
  const seasonNumber = seasonIndex + 1;
  const opts: StreamingOption[] = season.streamingOptions?.[motnCountry] ?? [];
  return opts
    .map((o) => mapStreamingOption(o, titleId, motnCountry, checkedAt, motnShowId, seasonNumber))
    .filter((o): o is AvailabilityObservation => o !== null);
}

/**
 * Map a full MOTN Show to an EnrichedCandidate.
 *
 * Returns null when the show has no subscription options for a V1 provider in
 * the requested country (should not appear in browse or recommendations).
 *
 * @param show        - Full MOTN Show object from the SDK
 * @param motnCountry - Lowercase MOTN country code (e.g. "il")
 * @param checkedAt   - Timestamp of the API call
 */
export function mapShowToCandidate(
  show: Show,
  motnCountry: string,
  checkedAt: Date,
): EnrichedCandidate | null {
  const countryOptions: StreamingOption[] = show.streamingOptions[motnCountry] ?? [];

  // Title-level observations (subscription + V1 only)
  const titleObs = countryOptions
    .map((o) => mapStreamingOption(o, "", motnCountry, checkedAt, show.id, null))
    .filter((o): o is AvailabilityObservation => o !== null);

  if (titleObs.length === 0) return null;

  // Season-level observations (only present when series_granularity=season)
  const seasonObs: AvailabilityObservation[] = (show.seasons ?? []).flatMap((s, idx) =>
    mapSeasonOptions(s, idx, "", motnCountry, checkedAt, show.id),
  );

  // Canonical poster: prefer w480, fall back to w360
  const posterUrl =
    show.imageSet.verticalPoster?.w480 ?? show.imageSet.verticalPoster?.w360 ?? null;
  const backdropUrl =
    show.imageSet.horizontalBackdrop?.w720 ?? show.imageSet.horizontalBackdrop?.w480 ?? null;

  return {
    externalIds: {
      imdbId: show.imdbId,
      tmdbId: show.tmdbId,
      motnId: show.id,
    },
    type: show.showType === "movie" ? "MOVIE" : "SERIES",
    title: show.title,
    originalTitle: show.originalTitle || undefined,
    releaseYear: show.releaseYear,
    firstAirYear: show.firstAirYear,
    observations: [...titleObs, ...seasonObs],
    _motn: {
      synopsis: show.overview,
      genres: show.genres.map((g) => ({ slug: g.id, name: g.name })),
      posterUrl,
      posterUrlExpiresAt: extractPosterExpiry(posterUrl),
      backdropUrl,
      rating: show.rating ?? null,
      seasonCount: show.seasonCount ?? null,
      episodeCount: show.episodeCount ?? null,
      runtime: show.runtime ?? null,
      lastAirYear: show.lastAirYear ?? null,
    },
  };
}
