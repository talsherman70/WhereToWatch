"use client";

/**
 * TitleGrid — responsive grid of TitleCards with Load More pagination.
 * Fetches data client-side, appending pages on "Load More".
 */

import { useCallback, useEffect, useState } from "react";
import { TitleCard, type TitleCardData } from "./TitleCard";
import { TitleGridSkeleton } from "./TitleSkeleton";

interface Props {
  initialItems: TitleCardData[];
  initialNextCursor: string | null;
  providerSlugs: string;
  country: string;
  fetchUrl: string; // base URL with all params except cursor
}

export function TitleGrid({
  initialItems,
  initialNextCursor,
  providerSlugs,
  country,
  fetchUrl,
}: Props) {
  const [items, setItems] = useState<TitleCardData[]>(initialItems);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset when fetchUrl changes (filter change)
  useEffect(() => {
    setItems(initialItems);
    setNextCursor(initialNextCursor);
    setError(null);
  }, [initialItems, initialNextCursor]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const url = `${fetchUrl}&cursor=${encodeURIComponent(nextCursor)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        items: TitleCardData[];
        nextCursor: string | null;
      };
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor);
    } catch {
      setError("Failed to load more titles. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [fetchUrl, nextCursor, loading]);

  if (items.length === 0 && !loading) {
    return null; // Let parent show EmptyState
  }

  return (
    <div>
      <div
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
        aria-label="Title results"
      >
        {items.map((title) => (
          <TitleCard key={title.id} title={title} providerSlugs={providerSlugs} country={country} />
        ))}
      </div>

      {error && (
        <p className="mt-4 text-center text-sm text-red-400" role="alert">
          {error}
        </p>
      )}

      {loading && (
        <div className="mt-4">
          <TitleGridSkeleton count={10} />
        </div>
      )}

      {nextCursor && !loading && (
        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={() => void loadMore()}
            className="rounded-lg bg-gray-800 px-6 py-2.5 text-sm font-medium text-gray-200 hover:bg-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            Load more
          </button>
        </div>
      )}
    </div>
  );
}
