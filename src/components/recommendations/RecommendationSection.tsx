"use client";

/**
 * RecommendationSection — renders a single homepage recommendation section.
 *
 * Displays a section heading, explanation text, and a grid of TitleCard items.
 * Shows an empty-state message when no items are available.
 */

import { TitleCard, type TitleCardData } from "../catalog/TitleCard";

interface RecommendationSectionProps {
  id: string;
  title: string;
  explanation: string;
  items: TitleCardData[];
  providerSlugs: string;
  country?: string;
}

export function RecommendationSection({
  title,
  explanation,
  items,
  providerSlugs,
  country = "IL",
}: RecommendationSectionProps) {
  return (
    <section className="space-y-3">
      <div className="space-y-0.5">
        <h2 className="text-lg font-bold text-gray-100">{title}</h2>
        {explanation && (
          <p className="text-sm text-gray-400">{explanation}</p>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-gray-500 py-4">Nothing to show here yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {items.map((item) => (
            <TitleCard
              key={item.id}
              title={item}
              providerSlugs={providerSlugs}
              country={country}
            />
          ))}
        </div>
      )}
    </section>
  );
}
