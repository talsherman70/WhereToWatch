/**
 * Search results page — lexical title search with eligibility filter.
 *
 * Server component: runs the search query server-side, returns initial results.
 * Client TitleGrid handles load-more pagination.
 *
 * FR-024: honest empty state when no results match.
 * FR-025: AI search deferred to M4; this page shows only lexical results.
 */

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../../src/lib/guest-context";
import { getDb } from "../../src/lib/db";
import { resolveProviderSlugsToIds } from "../../src/modules/profiles/service";
import { searchTitles, type SearchParams } from "../../src/modules/search/lexical";
import { TitleGrid } from "../../src/components/catalog/TitleGrid";
import { TitleGridSkeleton } from "../../src/components/catalog/TitleSkeleton";
import { EmptyState } from "../../src/components/ui/EmptyState";
import type { TitleListItem } from "../../src/modules/catalog/browse";
import type { TitleCardData } from "../../src/components/catalog/TitleCard";

const DEFAULT_COUNTRY = "IL";
const PAGE_LIMIT = 20;

interface PageProps {
  searchParams: Promise<{ q?: string; providers?: string; country?: string; type?: string }>;
}

export default async function SearchPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const query = sp.q?.trim() ?? "";

  // Get providers from URL param or cookie
  const cookieStore = await cookies();
  const cookieSlugs = parseGuestProviderCookie(
    cookieStore.get(GUEST_PROVIDERS_COOKIE)?.value,
  );
  const rawSlugs = sp.providers
    ? sp.providers.split(",").filter(Boolean)
    : cookieSlugs;

  if (rawSlugs.length === 0) {
    redirect("/onboarding");
  }

  if (!query) {
    redirect("/");
  }

  const country = sp.country?.toUpperCase() ?? DEFAULT_COUNTRY;
  const type =
    sp.type === "MOVIE" || sp.type === "SERIES" ? sp.type : undefined;

  const db = getDb();
  const resolved = await resolveProviderSlugsToIds(db, rawSlugs);
  const providerIds = resolved.map((p) => p.id);
  const providerSlugsParam = rawSlugs.join(",");

  const params: SearchParams = {
    query,
    providerIds,
    countryCode: country,
    type,
    limit: PAGE_LIMIT,
  };

  const result = await searchTitles(db, params);

  // Build fetch URL for client pagination
  const baseParams = new URLSearchParams({
    q: query,
    providers: providerSlugsParam,
    country,
    limit: String(PAGE_LIMIT),
  });
  if (type) baseParams.set("type", type);
  const fetchUrl = `/api/search?${baseParams.toString()}`;

  const serializedItems: TitleCardData[] = result.items.map(serializeTitle);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-100">
          Results for &ldquo;{query}&rdquo;
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          {result.items.length === 0
            ? "No matches found."
            : `${result.items.length}${result.hasMore ? "+" : ""} title${result.items.length !== 1 ? "s" : ""} — subscription-eligible only`}
        </p>
      </div>

      {serializedItems.length === 0 ? (
        <EmptyState
          heading={`No results for "${query}"`}
          body="No subscription-eligible titles matched your search. Try a different query, or check that your selected services include this title."
          actionHref="/"
          actionLabel="Browse all titles"
        />
      ) : (
        <Suspense fallback={<TitleGridSkeleton />}>
          <TitleGrid
            initialItems={serializedItems}
            initialNextCursor={result.nextCursor}
            providerSlugs={providerSlugsParam}
            country={country}
            fetchUrl={fetchUrl}
          />
        </Suspense>
      )}

      <p className="text-xs text-gray-600">
        Search mode: keyword match (title). AI-assisted natural-language search coming in a future update.
      </p>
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
