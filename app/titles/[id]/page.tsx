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

import Image from "next/image";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Check, Clock, Star } from "lucide-react";
import { getDb } from "../../../src/lib/db";
import { getAuthUserId } from "../../../src/lib/api-helpers";
import { resolveProviderSlugsToIds } from "../../../src/modules/profiles/service";
import { getTitleDetail } from "../../../src/modules/catalog/browse";
import { getTitleState, getRating } from "../../../src/modules/interactions/service";
import { recordEvent } from "../../../src/modules/interactions/events";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../../../src/lib/guest-context";
import { ProviderGlyph } from "../../../src/components/titles/ProviderBadge";
import { WatchlistButton } from "../../../src/components/interactions/WatchlistButton";
import { TitleStateBar } from "../../../src/components/interactions/TitleStateBar";
import { RatingStars } from "../../../src/components/interactions/RatingStars";
import { cn } from "../../../src/lib/utils";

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

  if (!UUID_RE.test(id)) notFound();

  const sp = await searchParams;

  const rawSlugs = sp.providers
    ? sp.providers.split(",").filter(Boolean)
    : [];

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

  if (userId) {
    void recordEvent(db, userId, "title_view", { titleId: id });
  }

  const year = detail.type === "MOVIE" ? detail.releaseYear : detail.firstAirYear;
  return (
    <div>
      {/* Backdrop hero */}
      <section className="grain relative isolate overflow-hidden">
        {detail.posterUrl && (
          <Image
            src={detail.posterUrl}
            alt=""
            fill
            sizes="100vw"
            className="absolute inset-0 -z-10 h-full w-full scale-110 object-cover opacity-30 blur-2xl"
            priority
            aria-hidden="true"
          />
        )}
        <div className="absolute inset-0 -z-10 bg-fade-r" />
        <div className="absolute inset-0 -z-10 bg-fade-b" />
        <div className="mx-auto max-w-7xl px-4 pb-12 pt-6 md:px-8 md:pb-16">
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Discover
          </Link>

          <div className="mt-8 grid gap-8 md:grid-cols-[260px_1fr] md:items-end lg:grid-cols-[300px_1fr]">
            {/* Poster */}
            <div className="relative mx-auto h-72 w-48 overflow-hidden rounded-2xl bg-muted shadow-poster ring-1 ring-border md:h-auto md:w-full md:aspect-[2/3]">
              {detail.posterUrl ? (
                <Image
                  src={detail.posterUrl}
                  alt={`Poster for ${detail.canonicalTitle}`}
                  fill
                  sizes="300px"
                  className="object-cover"
                  priority
                />
              ) : (
                <div className="flex h-full items-center justify-center text-muted-foreground">
                  <span className="text-6xl">🎬</span>
                </div>
              )}
            </div>

            {/* Meta */}
            <div className="animate-fade-up min-w-0">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
                {detail.type === "MOVIE" ? "Film" : "Series"}
                {detail.genres.length > 0 && ` · ${detail.genres.slice(0, 3).join(" / ")}`}
              </p>
              <h1 className="mt-2 font-display text-5xl leading-none tracking-tight md:text-7xl">
                {detail.canonicalTitle}
              </h1>
              {detail.originalTitle && detail.originalTitle !== detail.canonicalTitle && (
                <p className="mt-2 font-display text-xl italic text-muted-foreground">
                  {detail.originalTitle}
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
                {detail.rating != null && (
                  <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                    <Star className="h-4 w-4 fill-primary text-primary" aria-hidden="true" />
                    {detail.rating.toFixed(1)}
                  </span>
                )}
                {year && <span>{year}</span>}
                {detail.type === "MOVIE" && detail.runtime != null && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {Math.floor(detail.runtime / 60)}h {detail.runtime % 60}m
                  </span>
                )}
                {detail.type === "SERIES" && detail.seasonCount != null && detail.seasonCount > 0 && (
                  <span>
                    {detail.seasonCount} season{detail.seasonCount !== 1 ? "s" : ""}
                  </span>
                )}
              </div>

              {detail.synopsis && (
                <p className="mt-5 max-w-2xl leading-relaxed">{detail.synopsis}</p>
              )}

              {/* Action buttons */}
              <div className="mt-6 flex flex-wrap items-center gap-3">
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

              {/* Rating */}
              <div className="mt-5 flex items-center gap-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Your rating
                </span>
                <RatingStars
                  titleId={id}
                  initialStars={ratingRow?.stars ?? null}
                  userId={userId}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Where to watch + seasons */}
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-8 md:px-8 lg:grid-cols-[1fr_380px]">
        {/* Provider availability */}
        <section aria-labelledby="where-to-watch" className="rounded-2xl border border-border bg-card p-6">
          <h2 id="where-to-watch" className="font-display text-3xl">Where to watch</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Region: {country} · Subscription streaming only
          </p>
          <ul className="mt-5 space-y-3">
            {detail.titleAvailability.map((a) => (
              <li
                key={`${a.providerId}-${a.scope}`}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 rounded-xl border border-border p-3"
              >
                <ProviderGlyph slug={a.providerSlug} size="md" />
                <div className="min-w-0">
                  <p className="truncate font-semibold">
                    {PROVIDER_NAMES[a.providerSlug] ?? a.providerSlug}
                    {a.tierNote && (
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        ({a.tierNote})
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {a.status === "VERIFIED"
                      ? `Verified · ${formatDate(a.checkedAt)}`
                      : `May have changed · last checked ${staleDaysAgo(a.checkedAt)}d ago`}
                    {a.scope === "SEASON" && " · Season-level"}
                  </p>
                  {a.status === "STALE" && (
                    <p className="mt-0.5 text-xs text-amber-400">
                      ⚠ Availability may have changed. Check the provider directly.
                    </p>
                  )}
                </div>
                <div className="shrink-0 text-sm">
                  {a.deepLink ? (
                    <a
                      href={a.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Watch now
                    </a>
                  ) : a.fallbackLink ? (
                    <a
                      href={a.fallbackLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      Search →
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-primary">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Included
                    </span>
                  )}
                </div>
              </li>
            ))}
            {detail.titleAvailability.length === 0 && (
              <li className="py-4 text-sm text-muted-foreground">
                No verified streaming availability found for your selected services.
              </li>
            )}
          </ul>
          <p className="mt-4 text-xs text-muted-foreground">
            Availability sourced from Movie of the Night. Not guaranteed to be accurate.
          </p>
        </section>

        {/* Seasons */}
        {detail.type === "SERIES" && detail.seasonDetail.length > 0 && (
          <section aria-labelledby="seasons" className="rounded-2xl border border-border bg-card p-6">
            <h2 id="seasons" className="font-display text-3xl">Seasons</h2>
            <div className="mt-4 space-y-3">
              {detail.seasonDetail.map((season) => (
                <div
                  key={season.id}
                  className="rounded-xl border border-border p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">
                      Season {season.seasonNumber}
                      {season.name && ` — ${season.name}`}
                    </p>
                    {season.firstAirYear && (
                      <span className="text-xs text-muted-foreground">
                        {season.firstAirYear}
                        {season.lastAirYear && season.lastAirYear !== season.firstAirYear
                          ? `–${season.lastAirYear}`
                          : ""}
                      </span>
                    )}
                  </div>
                  <ul className="mt-2 space-y-1">
                    {season.availability.map((a) => (
                      <li key={a.providerId} className="flex items-center gap-3 text-sm">
                        <ProviderGlyph slug={a.providerSlug} size="sm" />
                        <span className={cn(a.status === "STALE" && "text-amber-400")}>
                          {PROVIDER_NAMES[a.providerSlug] ?? a.providerSlug}
                          {a.status === "STALE" && " ⚠"}
                        </span>
                        {a.deepLink && (
                          <a
                            href={a.deepLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ml-auto text-xs font-semibold text-primary hover:underline"
                          >
                            Watch →
                          </a>
                        )}
                      </li>
                    ))}
                    {season.availability.length === 0 && (
                      <li className="text-xs text-muted-foreground">Not available</li>
                    )}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              Only seasons with verified subscription availability are listed.
              Season-level availability does not imply all episodes are included.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
