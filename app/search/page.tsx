/**
 * Search results page — hybrid search (lexical + semantic) with eligibility filter.
 *
 * Server component: runs the search query server-side via hybridSearch, returns
 * initial results. Client TitleGrid handles load-more pagination via /api/search.
 *
 * Both the SSR render and client pagination use the same hybridSearch engine.
 * IP-based rate limiting applies to both paths. On the SSR path, a rate-limited
 * request degrades to lexical search rather than rejecting the page — the user
 * still gets results, just not AI-enhanced.
 *
 * FR-024: honest empty state when no results match.
 * FR-025: lexical fallback when embedding service is unavailable.
 */

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../../src/lib/guest-context";
import { getDb } from "../../src/lib/db";
import { resolveProviderSlugsToIds } from "../../src/modules/profiles/service";
import { hybridSearch } from "../../src/modules/search/hybrid";
import { checkRateLimit, hashIp } from "../../src/modules/search/rate-limit";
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

  // Per-IP rate limiting: shared window with /api/search pagination.
  // Exceeding the limit degrades to lexical mode (no embedding call) rather
  // than rejecting the page — the user still gets results.
  const headerStore = await headers();
  const rawIp =
    headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    headerStore.get("x-real-ip") ??
    "unknown";
  const { allowed: rlAllowed } = await checkRateLimit(db, hashIp(rawIp));

  const result = await hybridSearch(db, {
    query,
    providerIds,
    countryCode: country,
    type,
    limit: PAGE_LIMIT,
    forceLexical: !rlAllowed,
  });

  // Build fetch URL for client pagination (uses /api/search which applies rate limiting)
  const baseParams = new URLSearchParams({
    q: query,
    providers: providerSlugsParam,
    country,
    limit: String(PAGE_LIMIT),
  });
  if (type) baseParams.set("type", type);
  const fetchUrl = `/api/search?${baseParams.toString()}`;

  const serializedItems: TitleCardData[] = result.items.map(serializeTitle);

  const modeLabel = result.searchMode === "SEMANTIC" ? "AI-enhanced" : "keyword";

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
          {result.degraded && (
            <span className="ml-2 text-xs text-yellow-500">(keyword mode — AI unavailable)</span>
          )}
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
        {modeLabel === "AI-enhanced"
          ? "AI-enhanced search — understands natural language like \u201cpsychological thrillers with unexpected endings\u201d."
          : "Keyword search — exact title match."}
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
