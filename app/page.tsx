/**
 * Home page — browse eligible titles or redirect to onboarding.
 *
 * Server component: reads selected providers from cookie, fetches initial
 * page of titles server-side for fast first paint. Client TitleGrid handles
 * pagination.
 *
 * FR-001: guests must select >=1 provider before browsing.
 * Checkpoint D: authenticated users without active filters see personalized
 * recommendation sections instead of the flat browse grid.
 *
 * Performance: the page shell (hero) renders immediately via RSC streaming.
 * Heavy data fetches (titles / recommendation sections) are deferred into
 * async server components wrapped in Suspense boundaries so the browser
 * receives the hero HTML before any DB query completes.
 */

import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowRight, Sparkles } from "lucide-react";
import { Suspense } from "react";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../src/lib/guest-context";
import { getDb } from "../src/lib/db";
import { getAuthUserId } from "../src/lib/api-helpers";
import { resolveProviderSlugsToIds } from "../src/modules/profiles/service";
import {
  browseEligibleTitles,
  getActiveGenresCached,
  type TitleListItem,
} from "../src/modules/catalog/browse";
import { buildHomepageSections } from "../src/modules/recommendations/sections";
import { TitleGrid } from "../src/components/catalog/TitleGrid";
import { TitleGridSkeleton } from "../src/components/catalog/TitleSkeleton";
import { BrowseFilters } from "../src/components/catalog/BrowseFilters";
import { EmptyState } from "../src/components/ui/EmptyState";
import { RecommendationSection } from "../src/components/recommendations/RecommendationSection";
import type { TitleCardData } from "../src/components/catalog/TitleCard";

const DEFAULT_COUNTRY = "IL";
const PAGE_LIMIT = 20;

interface PageProps {
  searchParams: Promise<{ type?: string; genre?: string }>;
}

// ── Streaming content components ────────────────────────────────────────────
// These are async server components deferred behind Suspense boundaries so
// the hero renders before any slow DB query blocks the HTML stream.

interface BrowseContentProps {
  providerIds: string[];
  userId: string | null;
  type: "MOVIE" | "SERIES" | undefined;
  genreSlug: string | undefined;
  providerSlugsParam: string;
}

async function BrowseContent({
  providerIds,
  userId,
  type,
  genreSlug,
  providerSlugsParam,
}: BrowseContentProps) {
  const db = getDb();
  const [browseResult, genres] = await Promise.all([
    browseEligibleTitles(db, {
      providerIds,
      countryCode: DEFAULT_COUNTRY,
      type,
      genreSlug,
      limit: PAGE_LIMIT,
      hiddenByUser: userId ?? undefined,
    }),
    getActiveGenresCached([...providerIds].sort(), DEFAULT_COUNTRY),
  ]);

  const baseParams = new URLSearchParams({
    providers: providerSlugsParam,
    country: DEFAULT_COUNTRY,
    limit: String(PAGE_LIMIT),
  });
  if (type) baseParams.set("type", type);
  if (genreSlug) baseParams.set("genre", genreSlug);
  const fetchUrl = `/api/titles?${baseParams.toString()}`;

  const serializedItems: TitleCardData[] = browseResult.items.map(serializeTitle);

  return (
    <>
      <div className="sticky top-16 z-30 -mx-4 border-b border-border/60 bg-background/80 px-4 py-3 backdrop-blur-xl md:-mx-8 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl">
            {type === "MOVIE" ? "Movies" : type === "SERIES" ? "Series" : "Browse"}
          </h2>
          <BrowseFilters genres={genres} />
        </div>
      </div>

      {serializedItems.length === 0 ? (
        <div className="py-8">
          <EmptyState
            heading="No titles found"
            body={
              genreSlug
                ? "No titles match the selected genre for your subscriptions. Try a different genre or remove the filter."
                : "No titles found for your selected subscriptions. Try adjusting your service selection."
            }
            actionHref="/onboarding"
            actionLabel="Change subscriptions"
          />
        </div>
      ) : (
        <div className="py-6">
          <TitleGrid
            initialItems={serializedItems}
            initialNextCursor={browseResult.nextCursor}
            providerSlugs={providerSlugsParam}
            country={DEFAULT_COUNTRY}
            fetchUrl={fetchUrl}
          />
        </div>
      )}
    </>
  );
}

interface RecommendationsContentProps {
  userId: string;
  providerIds: string[];
  providerSlugsParam: string;
}

async function RecommendationsContent({
  userId,
  providerIds,
  providerSlugsParam,
}: RecommendationsContentProps) {
  const db = getDb();
  const [sections, genreList] = await Promise.all([
    buildHomepageSections(db, {
      userId,
      providerIds,
      countryCode: DEFAULT_COUNTRY,
      limit: PAGE_LIMIT,
    }),
    getActiveGenresCached([...providerIds].sort(), DEFAULT_COUNTRY),
  ]);

  const hasAnySections = sections.some((s) => s.items.length > 0);

  return (
    <>
      <div className="sticky top-16 z-30 -mx-4 border-b border-border/60 bg-background/80 px-4 py-3 backdrop-blur-xl md:-mx-8 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl">For You</h2>
          <BrowseFilters genres={genreList} />
        </div>
      </div>

      {!hasAnySections ? (
        <div className="py-8">
          <EmptyState
            heading="No recommendations yet"
            body="Rate or save some titles to get personalized recommendations."
            actionHref="/onboarding"
            actionLabel="Change subscriptions"
          />
        </div>
      ) : (
        <div>
          {sections.map((section) =>
            section.items.length > 0 ? (
              <RecommendationSection
                key={section.id}
                id={section.id}
                title={section.title}
                explanation={section.explanation}
                items={section.items.map(serializeTitle)}
                providerSlugs={providerSlugsParam}
                country={DEFAULT_COUNTRY}
              />
            ) : null,
          )}
        </div>
      )}
    </>
  );
}

// ── Content skeleton shown while async content is streaming ─────────────────

function ContentSkeleton() {
  return (
    <>
      <div className="sticky top-16 z-30 -mx-4 border-b border-border/60 bg-background/80 px-4 py-3 backdrop-blur-xl md:-mx-8 md:px-8">
        <div className="h-8 w-24 animate-pulse rounded bg-muted" />
      </div>
      <div className="py-6">
        <TitleGridSkeleton />
      </div>
    </>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default async function HomePage({ searchParams }: PageProps) {
  const cookieStore = await cookies();
  const rawProviders = cookieStore.get(GUEST_PROVIDERS_COOKIE)?.value;
  const selectedSlugs = parseGuestProviderCookie(rawProviders);

  // FR-001: redirect to onboarding if no providers selected
  if (selectedSlugs.length === 0) {
    redirect("/onboarding");
  }

  const params = await searchParams;
  const type =
    params.type === "MOVIE" || params.type === "SERIES" ? params.type : undefined;
  const genreSlug = params.genre ?? undefined;

  const db = getDb();
  const [resolvedProviders, userId] = await Promise.all([
    resolveProviderSlugsToIds(db, selectedSlugs),
    getAuthUserId(),
  ]);
  const providerIds = resolvedProviders.map((p) => p.id);
  const providerSlugsParam = selectedSlugs.join(",");

  const isFiltered = !!(type ?? genreSlug);

  if (userId && !isFiltered) {
    return (
      <div>
        <PageHero authenticated />
        <div className="mx-auto max-w-7xl px-4 md:px-8">
          <Suspense fallback={<ContentSkeleton />}>
            <RecommendationsContent
              userId={userId}
              providerIds={providerIds}
              providerSlugsParam={providerSlugsParam}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHero />
      <div className="mx-auto max-w-7xl px-4 md:px-8">
        <Suspense fallback={<ContentSkeleton />}>
          <BrowseContent
            providerIds={providerIds}
            userId={userId}
            type={type}
            genreSlug={genreSlug}
            providerSlugsParam={providerSlugsParam}
          />
        </Suspense>
      </div>
    </div>
  );
}

function PageHero({ authenticated = false }: { authenticated?: boolean }) {
  return (
    <section className="grain relative isolate overflow-hidden">
      <div className="absolute inset-0 -z-10 bg-gradient-to-br from-background via-background to-muted" />
      <div className="mx-auto max-w-7xl px-4 pb-14 pt-16 md:px-8 md:pb-20 md:pt-24">
        <div className="animate-fade-up max-w-2xl">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-background/50 px-3 py-1 text-xs font-semibold text-muted-foreground backdrop-blur">
            <Sparkles className="h-3.5 w-3.5 text-ai" aria-hidden="true" />
            Streaming discovery for Israel
          </p>
          <h1 className="font-display text-5xl leading-[0.95] tracking-tight sm:text-6xl md:text-7xl">
            {authenticated ? "Welcome back." : "Stop scrolling."}<br />
            <span className="italic text-gradient-ai">Start watching.</span>
          </h1>
          <p className="mt-5 max-w-lg text-base text-muted-foreground md:text-lg">
            Describe what you&apos;re in the mood for. We&apos;ll find it across the services you already pay for.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/search"
              className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" /> Search with AI
            </Link>
            <Link
              href="/onboarding"
              className="inline-flex items-center gap-2 rounded-full border border-border bg-background/50 px-5 py-2.5 text-sm font-semibold backdrop-blur transition hover:border-primary/50"
            >
              Change services <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function serializeTitle(item: TitleListItem): TitleCardData {
  return {
    ...item,
    availability: item.availability.map((a) => ({
      ...a,
      checkedAt:
        typeof a.checkedAt === "string"
          ? a.checkedAt
          : (a.checkedAt as unknown as Date).toISOString(),
    })),
  };
}
