/**
 * Tests for motn-mapper.ts using the M0 fixture files.
 *
 * These tests run with no network access and no API key.
 * Fixtures are the saved MOTN responses from Milestone 0 verification.
 */
import { describe, it, expect } from "vitest";
import { resolve } from "path";
import { readFileSync } from "fs";
import { mapShowToCandidate, mapStreamingOption } from "../motn-mapper";
import type { Show, StreamingOption } from "streaming-availability";

// ── Load fixtures ─────────────────────────────────────────────────────────────

function loadFixture(filename: string): unknown {
  const p = resolve(__dirname, "../../../../scripts/fixtures", filename);
  return JSON.parse(readFileSync(p, "utf-8"));
}

const netflixMoviesFixture = loadFixture("check2-netflix-movies.json") as {
  shows: Show[];
  hasMore: boolean;
  nextCursor: string | null;
};

const seriesDetailFixture = loadFixture("check3-series-detail.json") as Show;

const appleMoviesFixture = loadFixture("check2-apple-movies.json") as {
  shows: Show[];
};

const checkedAt = new Date("2026-11-17T00:00:00Z");
const MOTN_COUNTRY = "il";

// ── mapShowToCandidate ────────────────────────────────────────────────────────

describe("mapShowToCandidate — Netflix movie", () => {
  const show = netflixMoviesFixture.shows[0]!;
  const candidate = mapShowToCandidate(show, MOTN_COUNTRY, checkedAt);

  it("produces a non-null candidate for a Netflix subscription title", () => {
    expect(candidate).not.toBeNull();
  });

  it("maps showType movie → MOVIE", () => {
    expect(candidate?.type).toBe("MOVIE");
  });

  it("copies title and originalTitle from the show", () => {
    expect(candidate?.title).toBe(show.title);
    expect(candidate?.originalTitle).toBe(show.originalTitle || undefined);
  });

  it("sets MOTN, IMDb, and TMDB external IDs", () => {
    expect(candidate?.externalIds.motnId).toBe(show.id);
    expect(candidate?.externalIds.imdbId).toBe(show.imdbId);
    expect(candidate?.externalIds.tmdbId).toBe(show.tmdbId);
  });

  it("produces at least one SUBSCRIPTION title-scoped observation", () => {
    const subObs = candidate?.observations.filter(
      (o) => o.offerType === "SUBSCRIPTION" && o.scope === "TITLE",
    );
    expect(subObs?.length).toBeGreaterThan(0);
  });

  it("sets providerSlug to netflix", () => {
    const obs = candidate?.observations.find((o) => o.scope === "TITLE");
    expect(obs?.providerSlug).toBe("netflix");
  });

  it("stores country code in uppercase", () => {
    const obs = candidate?.observations[0];
    expect(obs?.countryCode).toBe("IL");
  });

  it("sets status to VERIFIED", () => {
    const obs = candidate?.observations[0];
    expect(obs?.status).toBe("VERIFIED");
  });

  it("sets source to movie_of_the_night", () => {
    const obs = candidate?.observations[0];
    expect(obs?.source).toBe("movie_of_the_night");
  });

  it("sets checkedAt to the provided timestamp", () => {
    const obs = candidate?.observations[0];
    expect(obs?.checkedAt.getTime()).toBe(checkedAt.getTime());
  });

  it("includes a deepLink from the streaming option", () => {
    const obs = candidate?.observations[0];
    expect(obs?.deepLink).toBeTruthy();
    expect(obs?.deepLink).toMatch(/^https?:\/\//);
  });

  it("sets sentinel titleId '' (ingestion job replaces it)", () => {
    expect(candidate?.observations[0]?.titleId).toBe("");
  });

  it("extracts posterUrl from verticalPoster.w480 or w360", () => {
    expect(candidate?._motn.posterUrl).toBeTruthy();
  });

  it("extracts posterUrlExpiresAt from the CDN URL Expires param", () => {
    expect(candidate?._motn.posterUrlExpiresAt).not.toBeNull();
    expect(candidate?._motn.posterUrlExpiresAt).toBeInstanceOf(Date);
  });

  it("includes genres array", () => {
    expect(candidate?._motn.genres.length).toBeGreaterThan(0);
    expect(candidate?._motn.genres[0]).toHaveProperty("slug");
    expect(candidate?._motn.genres[0]).toHaveProperty("name");
  });

  it("sets synopsis from show.overview", () => {
    expect(candidate?._motn.synopsis).toBe(show.overview);
  });
});

describe("mapShowToCandidate — series with seasons", () => {
  const show = seriesDetailFixture;
  const candidate = mapShowToCandidate(show, MOTN_COUNTRY, checkedAt);

  it("produces a non-null candidate", () => {
    expect(candidate).not.toBeNull();
  });

  it("maps showType series → SERIES", () => {
    expect(candidate?.type).toBe("SERIES");
  });

  it("includes title-scoped observations", () => {
    const titleObs = candidate?.observations.filter((o) => o.scope === "TITLE");
    expect(titleObs?.length).toBeGreaterThan(0);
  });

  it("includes season-scoped observations when seasons are present", () => {
    if (!show.seasons?.length) return; // skip if fixture has no seasons
    const seasonObs = candidate?.observations.filter((o) => o.scope === "SEASON");
    expect(seasonObs?.length).toBeGreaterThan(0);
  });

  it("derives season_number as index + 1", () => {
    if (!show.seasons?.length) return;
    const seasonObs = candidate?.observations.filter((o) => o.scope === "SEASON");
    const numbers = seasonObs?.map((o) => o.seasonNumber);
    expect(numbers).toContain(1);
  });
});

describe("mapShowToCandidate — Apple TV subscription filter", () => {
  it("returns null for a show with only rent/buy options in IL", () => {
    // Apple IL movies fixture: first page is 100% rent/buy (confirmed in feasibility report)
    // Find the first show that has ONLY non-subscription options
    const rentOnlyShow = appleMoviesFixture.shows.find((s) => {
      const ilOpts = s.streamingOptions[MOTN_COUNTRY] ?? [];
      return ilOpts.length > 0 && ilOpts.every((o) => o.type !== "subscription");
    });
    if (!rentOnlyShow) return; // skip if fixture doesn't have such a show

    const candidate = mapShowToCandidate(rentOnlyShow, MOTN_COUNTRY, checkedAt);
    expect(candidate).toBeNull();
  });
});

// ── mapStreamingOption ────────────────────────────────────────────────────────

describe("mapStreamingOption", () => {
  const show = netflixMoviesFixture.shows[0]!;
  const ilOpts = show.streamingOptions[MOTN_COUNTRY] ?? [];
  const subscriptionOpt = ilOpts.find((o) => o.type === "subscription")!;

  it("returns null for a non-V1 provider", () => {
    const fakeOpt: StreamingOption = {
      ...subscriptionOpt,
      service: { ...subscriptionOpt.service, id: "mubi" },
    };
    expect(mapStreamingOption(fakeOpt, "", MOTN_COUNTRY, checkedAt, show.id)).toBeNull();
  });

  it("returns null for a rent offer", () => {
    const rentOpt: StreamingOption = { ...subscriptionOpt, type: "rent" as never };
    expect(mapStreamingOption(rentOpt, "", MOTN_COUNTRY, checkedAt, show.id)).toBeNull();
  });

  it("returns null for a buy offer", () => {
    const buyOpt: StreamingOption = { ...subscriptionOpt, type: "buy" as never };
    expect(mapStreamingOption(buyOpt, "", MOTN_COUNTRY, checkedAt, show.id)).toBeNull();
  });

  it("returns an observation for a valid subscription option", () => {
    const obs = mapStreamingOption(subscriptionOpt, "uuid-1", MOTN_COUNTRY, checkedAt, show.id);
    expect(obs).not.toBeNull();
    expect(obs?.offerType).toBe("SUBSCRIPTION");
    expect(obs?.titleId).toBe("uuid-1");
  });

  it("sets seasonNumber when provided", () => {
    const obs = mapStreamingOption(subscriptionOpt, "", MOTN_COUNTRY, checkedAt, show.id, 2);
    expect(obs?.seasonNumber).toBe(2);
    expect(obs?.scope).toBe("SEASON");
  });

  it("sets scope TITLE when seasonNumber is null", () => {
    const obs = mapStreamingOption(subscriptionOpt, "", MOTN_COUNTRY, checkedAt, show.id, null);
    expect(obs?.scope).toBe("TITLE");
    expect(obs?.seasonNumber).toBeNull();
  });

  it("includes rawReference with motnShowId", () => {
    const obs = mapStreamingOption(subscriptionOpt, "", MOTN_COUNTRY, checkedAt, show.id);
    const ref = JSON.parse(obs!.rawReference) as { motnShowId: string };
    expect(ref.motnShowId).toBe(show.id);
  });
});
