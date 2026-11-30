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

import Link from "next/link";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { Search, Sparkles, Type } from "lucide-react";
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
  searchParams: Promise<{ q?: string; mode?: string; providers?: string; country?: string; type?: string }>;
}

export default async function SearchPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const query = sp.q?.trim() ?? "";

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
  const isAiMode = sp.mode !== "keyword";

  const db = getDb();
  const resolved = await resolveProviderSlugsToIds(db, rawSlugs);
  const providerIds = resolved.map((p) => p.id);
  const providerSlugsParam = rawSlugs.join(",");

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
    forceLexical: !rlAllowed || !isAiMode,
  });

  const baseParams = new URLSearchParams({
    q: query,
    providers: providerSlugsParam,
    country,
    limit: String(PAGE_LIMIT),
  });
  if (type) baseParams.set("type", type);
  const fetchUrl = `/api/search?${baseParams.toString()}`;

  const serializedItems: TitleCardData[] = result.items.map(serializeTitle);
  const isAiEnhanced = result.searchMode === "SEMANTIC";

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 md:px-8">
      <h1 className="font-display text-5xl tracking-tight md:text-6xl">Search</h1>
      <p className="mt-2 text-muted-foreground">
        Type a title, or describe what you feel like watching.
      </p>

      {/* Result status bar */}
      <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
        {isAiEnhanced ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-ai px-3 py-1 text-xs font-bold text-primary-foreground">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            AI-enhanced results
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-bold">
            <Type className="h-3.5 w-3.5" aria-hidden="true" />
            Keyword match
          </span>
        )}
        {result.degraded && (
          <span className="rounded border border-amber-500/40 px-2 py-0.5 text-xs text-amber-400">
            keyword mode — AI unavailable
          </span>
        )}
        {result.items.length > 0 && (
          <span className="text-muted-foreground">
            Results for &ldquo;{query}&rdquo; &mdash;{" "}
            {result.items.length}{result.hasMore ? "+" : ""}{" "}
            {result.items.length === 1 ? "title" : "titles"}
          </span>
        )}
      </div>

      {/* Change query link */}
      <div className="mt-4">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-sm text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
        >
          <Search className="h-4 w-4" aria-hidden="true" /> New search
        </Link>
      </div>

      <div className="mt-8">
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
      </div>

      <p className="mt-10 text-xs text-muted-foreground">
        {isAiEnhanced
          ? "AI-enhanced search — understands natural language like \u201cpsychological thrillers with unexpected endings\u201d."
          : "Keyword search — exact title match. Add ?mode=ai to use AI-enhanced search."}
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
