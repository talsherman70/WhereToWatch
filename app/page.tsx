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
 */

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../src/lib/guest-context";
import { getDb } from "../src/lib/db";
import { getAuthUserId } from "../src/lib/api-helpers";
import { resolveProviderSlugsToIds } from "../src/modules/profiles/service";
import {
  browseEligibleTitles,
  getActiveGenres,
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

  // Checkpoint D: authenticated users without filters see recommendation sections
  const isFiltered = !!(type ?? genreSlug);

  if (userId && !isFiltered) {
    // ── Recommendation sections view ────────────────────────────────────────
    const [sections, genreList] = await Promise.all([
      buildHomepageSections(db, {
        userId,
        providerIds,
        countryCode: DEFAULT_COUNTRY,
        limit: PAGE_LIMIT,
      }),
      getActiveGenres(db, providerIds, DEFAULT_COUNTRY),
    ]);

    const hasAnySections = sections.some((s) => s.items.length > 0);

    return (
      <div className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-xl font-bold text-gray-100">For You</h1>
          <Suspense fallback={null}>
            <BrowseFilters genres={genreList} />
          </Suspense>
        </div>

        {!hasAnySections ? (
          <EmptyState
            heading="No recommendations yet"
            body="Rate or save some titles to get personalized recommendations."
            actionHref="/onboarding"
            actionLabel="Change subscriptions"
          />
        ) : (
          <div className="space-y-10">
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
      </div>
    );
  }

  // ── Browse / guest view (unchanged) ───────────────────────────────────────
  const [browseResult, genres] = await Promise.all([
    browseEligibleTitles(db, {
      providerIds,
      countryCode: DEFAULT_COUNTRY,
      type,
      genreSlug,
      limit: PAGE_LIMIT,
      hiddenByUser: userId ?? undefined,
    }),
    getActiveGenres(db, providerIds, DEFAULT_COUNTRY),
  ]);

  // Build fetch URL for client-side pagination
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold text-gray-100">
          {type === "MOVIE" ? "Movies" : type === "SERIES" ? "Series" : "Browse"}
        </h1>
        <Suspense fallback={null}>
          <BrowseFilters genres={genres} />
        </Suspense>
      </div>

      {serializedItems.length === 0 ? (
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
      ) : (
        <Suspense fallback={<TitleGridSkeleton />}>
          <TitleGrid
            initialItems={serializedItems}
            initialNextCursor={browseResult.nextCursor}
            providerSlugs={providerSlugsParam}
            country={DEFAULT_COUNTRY}
            fetchUrl={fetchUrl}
          />
        </Suspense>
      )}
    </div>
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
