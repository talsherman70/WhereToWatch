/**
 * Watchlist page — shows all titles the authenticated user has watchlisted.
 *
 * Authentication: requires a valid session. Unauthenticated users are redirected
 * to /onboarding (where they also pick providers), which links to sign-in.
 *
 * Provider context: reads selected providers from cookie so availability badges
 * are shown correctly. Redirects to /onboarding if no providers selected.
 *
 * FR-035: watchlisted titles shown with subscription availability for selected providers.
 * Subscription eligibility is shown but not enforced — the user can keep a title
 * on their watchlist even if it has become unavailable on their current services.
 */

import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Bookmark } from "lucide-react";
import { getDb } from "../../src/lib/db";
import { getAuthUserId } from "../../src/lib/api-helpers";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../../src/lib/guest-context";
import { resolveProviderSlugsToIds } from "../../src/modules/profiles/service";
import { getWatchlistedTitles } from "../../src/modules/interactions/service";
import { TitleCard } from "../../src/components/catalog/TitleCard";
import { EmptyState } from "../../src/components/ui/EmptyState";
import { Button } from "../../src/components/ui/button";
import type { TitleCardData } from "../../src/components/catalog/TitleCard";
import type { TitleListItem } from "../../src/modules/catalog/browse";

const DEFAULT_COUNTRY = "IL";
const PAGE_LIMIT = 20;

interface PageProps {
  searchParams: Promise<{ cursor?: string }>;
}

export default async function WatchlistPage({ searchParams }: PageProps) {
  const userId = await getAuthUserId();
  if (!userId) {
    redirect("/onboarding");
  }

  const cookieStore = await cookies();
  const rawProviders = cookieStore.get(GUEST_PROVIDERS_COOKIE)?.value;
  const selectedSlugs = parseGuestProviderCookie(rawProviders);

  if (selectedSlugs.length === 0) {
    redirect("/onboarding");
  }

  const db = getDb();
  const resolvedProviders = await resolveProviderSlugsToIds(db, selectedSlugs);
  const providerIds = resolvedProviders.map((p) => p.id);
  const providerSlugsParam = selectedSlugs.join(",");

  if (providerIds.length === 0) {
    redirect("/onboarding");
  }

  const sp = await searchParams;
  const cursor = sp.cursor;

  const result = await getWatchlistedTitles(db, {
    userId,
    providerIds,
    countryCode: DEFAULT_COUNTRY,
    cursor,
    limit: PAGE_LIMIT,
  });

  const items: TitleCardData[] = result.items.map(serializeTitle);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-5xl tracking-tight md:text-6xl">
            <Bookmark className="inline h-10 w-10 text-primary" aria-hidden="true" /> Watchlist
          </h1>
          <p className="mt-2 text-muted-foreground">
            Titles you want to watch on your selected services
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/">← Discover</Link>
        </Button>
      </div>

      <div className="mt-8">
        {items.length === 0 && !cursor ? (
          <EmptyState
            heading="Your watchlist is empty"
            body="Browse titles and tap the Watchlist button on any title to save it here."
            actionHref="/"
            actionLabel="Browse titles"
          />
        ) : items.length === 0 ? (
          <EmptyState
            heading="No more titles"
            body="You've reached the end of your watchlist."
            actionHref="/watchlist"
            actionLabel="Back to start"
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {items.map((title) => (
                <TitleCard
                  key={title.id}
                  title={title}
                  providerSlugs={providerSlugsParam}
                  country={DEFAULT_COUNTRY}
                />
              ))}
            </div>

            <div className="mt-10 flex items-center justify-between">
              {cursor ? (
                <Button asChild variant="outline">
                  <Link href="/watchlist">← First page</Link>
                </Button>
              ) : (
                <span />
              )}

              {result.hasMore && result.nextCursor && (
                <Button asChild>
                  <Link href={`/watchlist?cursor=${encodeURIComponent(result.nextCursor)}`}>
                    Next page →
                  </Link>
                </Button>
              )}
            </div>
          </>
        )}
      </div>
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
