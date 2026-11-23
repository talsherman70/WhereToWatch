"use client";

/**
 * BrowseFilters — type selector (All / Movies / Series) and genre dropdown.
 * Updates URL search params to trigger SSR re-fetch.
 */

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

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
      // Reset cursor when filters change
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
      {/* Type filter */}
      <div className="flex overflow-hidden rounded-lg border border-gray-700">
        {typeButtons.map(({ label, value }) => (
          <button
            key={value}
            type="button"
            onClick={() => updateParam("type", value)}
            className={[
              "px-3 py-1.5 text-sm font-medium transition-colors",
              currentType === value
                ? "bg-blue-600 text-white"
                : "bg-gray-900 text-gray-400 hover:bg-gray-800 hover:text-gray-200",
            ].join(" ")}
            aria-pressed={currentType === value}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Genre filter */}
      {genres.length > 0 && (
        <select
          value={currentGenre}
          onChange={(e) => updateParam("genre", e.target.value)}
          className="rounded-lg border border-gray-700 bg-gray-900 px-3 py-1.5 text-sm text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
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
