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

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getDb } from "../../src/lib/db";
import { getAuthUserId } from "../../src/lib/api-helpers";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../../src/lib/guest-context";
import { resolveProviderSlugsToIds } from "../../src/modules/profiles/service";
import { getWatchlistedTitles } from "../../src/modules/interactions/service";
import { TitleCard } from "../../src/components/catalog/TitleCard";
import { EmptyState } from "../../src/components/ui/EmptyState";
import type { TitleCardData } from "../../src/components/catalog/TitleCard";
import type { TitleListItem } from "../../src/modules/catalog/browse";

const DEFAULT_COUNTRY = "IL";
const PAGE_LIMIT = 20;

interface PageProps {
  searchParams: Promise<{ cursor?: string }>;
}

export default async function WatchlistPage({ searchParams }: PageProps) {
  // ── Authentication gate ────────────────────────────────────────────────────
  const userId = await getAuthUserId();
  if (!userId) {
    redirect("/onboarding");
  }

  // ── Provider context ────────────────────────────────────────────────────────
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

  // ── Fetch watchlist ─────────────────────────────────────────────────────────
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
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-100">My Watchlist</h1>
          <p className="mt-0.5 text-sm text-gray-400">
            Titles you want to watch on your selected services
          </p>
        </div>
        <Link
          href="/"
          className="rounded-lg bg-gray-800 px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-700 hover:text-gray-100 transition-colors"
        >
          ← Browse
        </Link>
      </div>

      {/* Content */}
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
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {items.map((title) => (
              <TitleCard
                key={title.id}
                title={title}
                providerSlugs={providerSlugsParam}
                country={DEFAULT_COUNTRY}
              />
            ))}
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between pt-4">
            {cursor ? (
              <Link
                href="/watchlist"
                className="rounded-lg bg-gray-800 px-4 py-2 text-sm text-gray-300 hover:bg-gray-700"
              >
                ← First page
              </Link>
            ) : (
              <span />
            )}

            {result.hasMore && result.nextCursor && (
              <Link
                href={`/watchlist?cursor=${encodeURIComponent(result.nextCursor)}`}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
              >
                Next page →
              </Link>
            )}
          </div>
        </>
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
