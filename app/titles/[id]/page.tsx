/**
 * Title detail page.
 *
 * Shows full metadata, season availability, per-provider deep links,
 * freshness indicators, and stale warnings.
 *
 * FR-012: stale observations surfaced with warning and timestamp.
 * FR-014: season-level availability shown; never claims coverage per season from title-level obs.
 * FR-015: deep links shown only when present in DB (verified source URL).
 * FR-016: explains eligible providers, scope, freshness, tier ambiguity.
 */

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { getDb } from "../../../src/lib/db";
import { getAuthUserId } from "../../../src/lib/api-helpers";
import { resolveProviderSlugsToIds } from "../../../src/modules/profiles/service";
import { getTitleDetail } from "../../../src/modules/catalog/browse";
import { getTitleState, getRating } from "../../../src/modules/interactions/service";
import { recordEvent } from "../../../src/modules/interactions/events";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../../../src/lib/guest-context";
import { AvailabilityBadge } from "../../../src/components/catalog/AvailabilityBadge";
import { WatchlistButton } from "../../../src/components/interactions/WatchlistButton";
import { TitleStateBar } from "../../../src/components/interactions/TitleStateBar";
import { RatingStars } from "../../../src/components/interactions/RatingStars";

const DEFAULT_COUNTRY = "IL";

const PROVIDER_NAMES: Record<string, string> = {
  netflix: "Netflix",
  prime: "Prime Video",
  apple: "Apple TV+",
  hbo: "Max",
};

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ providers?: string; country?: string }>;
}

function formatDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("en-GB", { year: "numeric", month: "short", day: "numeric" });
}

function staleDaysAgo(checkedAt: Date | string): number {
  const d = typeof checkedAt === "string" ? new Date(checkedAt) : checkedAt;
  return Math.floor((Date.now() - d.getTime()) / 86_400_000);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TitleDetailPage({ params, searchParams }: PageProps) {
  const { id } = await params;

  // Guard: reject non-UUID path segments before hitting the DB
  if (!UUID_RE.test(id)) notFound();

  const sp = await searchParams;

  // Get providers from URL param or cookie fallback
  const rawSlugs = sp.providers
    ? sp.providers.split(",").filter(Boolean)
    : (() => {
        // This is called during SSR; cookies() is available
        return [];
      })();

  const cookieStore = await cookies();
  const cookieSlugs = parseGuestProviderCookie(
    cookieStore.get(GUEST_PROVIDERS_COOKIE)?.value,
  );
  const selectedSlugs = rawSlugs.length > 0 ? rawSlugs : cookieSlugs;

  if (selectedSlugs.length === 0) {
    redirect("/onboarding");
  }

  const country = sp.country?.toUpperCase() ?? DEFAULT_COUNTRY;

  const db = getDb();
  const [resolved, userId] = await Promise.all([
    resolveProviderSlugsToIds(db, selectedSlugs),
    getAuthUserId(),
  ]);
  const providerIds = resolved.map((p) => p.id);

  if (providerIds.length === 0) {
    redirect("/onboarding");
  }

  const [detail, titleState, ratingRow] = await Promise.all([
    getTitleDetail(db, id, providerIds, country),
    userId ? getTitleState(db, userId, id) : Promise.resolve(null),
    userId ? getRating(db, userId, id) : Promise.resolve(null),
  ]);
  if (!detail) notFound();

  // Fire-and-forget title_view event (deduplicated per user+title per hour)
  if (userId) {
    void recordEvent(db, userId, "title_view", { titleId: id });
  }

  const year = detail.type === "MOVIE" ? detail.releaseYear : detail.firstAirYear;
  const providerSlugsParam = selectedSlugs.join(",");
  const backHref = `/?providers=${providerSlugsParam}`;

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      {/* Back link */}
      <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-gray-200">
        ← Back to browse
      </Link>

      {/* Hero */}
      <div className="flex flex-col gap-6 sm:flex-row">
        {/* Poster */}
        <div className="relative mx-auto h-72 w-48 shrink-0 overflow-hidden rounded-lg bg-gray-800 sm:mx-0">
          {detail.posterUrl ? (
            <Image
              src={detail.posterUrl}
              alt={`Poster for ${detail.canonicalTitle}`}
              fill
              sizes="192px"
              className="object-cover"
              priority
            />
          ) : (
            <div className="flex h-full items-center justify-center text-5xl text-gray-600">
              🎬
            </div>
          )}
        </div>

        {/* Meta */}
        <div className="flex flex-col gap-3">
          <div>
            <span className="text-xs font-medium uppercase tracking-wider text-gray-500">
              {detail.type === "MOVIE" ? "Movie" : "Series"}
            </span>
            <h1 className="mt-1 text-2xl font-bold leading-tight text-gray-100 sm:text-3xl">
              {detail.canonicalTitle}
            </h1>
            {detail.originalTitle && detail.originalTitle !== detail.canonicalTitle && (
              <p className="mt-0.5 text-sm text-gray-400">{detail.originalTitle}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-400">
            {year && <span>{year}</span>}
            {detail.type === "MOVIE" && detail.runtime != null && (
              <span>{detail.runtime} min</span>
            )}
            {detail.type === "SERIES" && detail.seasonCount != null && detail.seasonCount > 0 && (
              <span>
                {detail.seasonCount} season{detail.seasonCount !== 1 ? "s" : ""}
              </span>
            )}
            {detail.rating != null && (
              <span>★ {detail.rating.toFixed(1)}</span>
            )}
          </div>

          {detail.genres.length > 0 && (
            <p className="text-sm text-gray-500">{detail.genres.join(" · ")}</p>
          )}

          {/* Provider availability summary */}
          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-gray-500">
              Available on
            </p>
            <div className="flex flex-wrap gap-2">
              {detail.availability.map((a) => (
                <AvailabilityBadge
                  key={a.providerId}
                  providerSlug={a.providerSlug}
                  displayName={PROVIDER_NAMES[a.providerSlug] ?? a.providerSlug}
                  status={a.status}
                  warning={
                    a.status === "STALE"
                      ? `Availability last verified ${staleDaysAgo(a.checkedAt)} days ago`
                      : undefined
                  }
                />
              ))}
            </div>
          </div>

          {detail.synopsis && (
            <p className="max-w-prose text-sm leading-relaxed text-gray-300">{detail.synopsis}</p>
          )}

          {/* Interaction controls — authenticated users get full controls; guests see sign-in prompts */}
          <div className="flex flex-col gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <WatchlistButton
                titleId={id}
                initialWatchlisted={titleState?.watchlisted ?? false}
                userId={userId}
              />
              <TitleStateBar
                titleId={id}
                initialWatched={titleState?.watched ?? false}
                initialHidden={titleState?.hidden ?? false}
                userId={userId}
              />
            </div>
            <div>
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-500">
                Your rating
              </p>
              <RatingStars
                titleId={id}
                initialStars={ratingRow?.stars ?? null}
                userId={userId}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Availability detail */}
      {detail.titleAvailability.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-semibold text-gray-200">Streaming details</h2>
          <div className="space-y-3">
            {detail.titleAvailability.map((a) => (
              <div
                key={`${a.providerId}-${a.scope}`}
                className="rounded-lg border border-gray-800 bg-gray-900 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="font-medium text-gray-100">
                      {PROVIDER_NAMES[a.providerSlug] ?? a.providerSlug}
                    </span>
                    {a.tierNote && (
                      <span className="ml-2 text-xs text-gray-500">({a.tierNote})</span>
                    )}
                  </div>
                  <AvailabilityBadge
                    providerSlug={a.providerSlug}
                    displayName={a.status === "VERIFIED" ? "Verified" : "May have changed"}
                    status={a.status}
                  />
                </div>

                <p className="mt-1 text-xs text-gray-500">
                  Last checked: {formatDate(a.checkedAt)}
                  {a.validUntil && ` · Valid until: ${formatDate(a.validUntil)}`}
                </p>

                {a.status === "STALE" && (
                  <p className="mt-1 text-xs text-amber-400">
                    ⚠ Availability was verified {staleDaysAgo(a.checkedAt)} days ago and may have changed. Check the provider directly.
                  </p>
                )}

                {a.scope === "SEASON" && (
                  <p className="mt-1 text-xs text-gray-500">
                    Season-level availability — specific seasons listed below.
                  </p>
                )}

                {/* Deep link */}
                <div className="mt-2 flex gap-3 text-sm">
                  {a.deepLink && (
                    <a
                      href={a.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-blue-400 hover:text-blue-300"
                    >
                      Watch now →
                    </a>
                  )}
                  {a.fallbackLink && !a.deepLink && (
                    <a
                      href={a.fallbackLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-gray-400 hover:text-gray-200"
                    >
                      Search on {PROVIDER_NAMES[a.providerSlug] ?? a.providerSlug} →
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Seasons */}
      {detail.type === "SERIES" && detail.seasonDetail.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-semibold text-gray-200">Seasons</h2>
          <div className="space-y-2">
            {detail.seasonDetail.map((season) => (
              <div
                key={season.id}
                className="rounded-lg border border-gray-800 bg-gray-900 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-medium text-gray-100">
                      Season {season.seasonNumber}
                      {season.name && ` — ${season.name}`}
                    </span>
                    {season.firstAirYear && (
                      <span className="ml-2 text-sm text-gray-500">
                        ({season.firstAirYear}
                        {season.lastAirYear && season.lastAirYear !== season.firstAirYear
                          ? `–${season.lastAirYear}`
                          : ""}
                        )
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {season.availability.map((a) => (
                      <AvailabilityBadge
                        key={a.providerId}
                        providerSlug={a.providerSlug}
                        displayName={PROVIDER_NAMES[a.providerSlug] ?? a.providerSlug}
                        status={a.status}
                        warning={
                          a.status === "STALE"
                            ? `Last verified ${staleDaysAgo(a.checkedAt)} days ago`
                            : undefined
                        }
                      />
                    ))}
                    {season.availability.length === 0 && (
                      <span className="text-xs text-gray-600">Not available</span>
                    )}
                  </div>
                </div>
                {/* Season-level deep links */}
                {season.availability.some((a) => a.deepLink) && (
                  <div className="mt-2 flex gap-3 text-sm">
                    {season.availability
                      .filter((a) => a.deepLink)
                      .map((a) => (
                        <a
                          key={a.providerId}
                          href={a.deepLink!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-blue-400 hover:text-blue-300"
                        >
                          Watch on {PROVIDER_NAMES[a.providerSlug] ?? a.providerSlug} →
                        </a>
                      ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-gray-600">
            Only seasons with verified subscription availability are listed.
            Season-level availability does not imply all episodes are included.
          </p>
        </section>
      )}

      {/* Attribution */}
      <p className="text-xs text-gray-600">
        Availability data sourced from Movie of the Night. Accuracy is not guaranteed.
      </p>
    </div>
  );
}
