"use client";

/**
 * BrowseFilters — type selector (All / Movies / Series) and genre dropdown.
 * Updates URL search params to trigger SSR re-fetch.
 */

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { cn } from "@/lib/utils";

export interface GenreOption {
  id: string;
  slug: string;
  name: string;
}

interface Props {
  genres: GenreOption[];
}

export function BrowseFilters({ genres }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const currentType = searchParams.get("type") ?? "";
  const currentGenre = searchParams.get("genre") ?? "";

  const updateParam = useCallback(
    (key: string, value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value) params.set(key, value);
      else params.delete(key);
      params.delete("cursor");
      router.push(`?${params.toString()}`);
    },
    [router, searchParams],
  );

  const typeButtons = [
    { label: "All", value: "" },
    { label: "Movies", value: "MOVIE" },
    { label: "Series", value: "SERIES" },
  ];

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex overflow-hidden rounded-full border border-border">
        {typeButtons.map(({ label, value }) => (
          <button
            key={value}
            type="button"
            onClick={() => updateParam("type", value)}
            className={cn(
              "px-3 py-1.5 text-sm font-medium transition-colors",
              currentType === value
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
            aria-pressed={currentType === value}
          >
            {label}
          </button>
        ))}
      </div>

      {genres.length > 0 && (
        <select
          value={currentGenre}
          onChange={(e) => updateParam("genre", e.target.value)}
          className="h-9 rounded-full border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Filter by genre"
        >
          <option value="">All genres</option>
          {genres.map((g) => (
            <option key={g.slug} value={g.slug}>
              {g.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
