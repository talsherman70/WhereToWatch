"use client";

/**
 * RecommendationSection — renders a single homepage recommendation section
 * as a horizontally-scrollable TitleRow.
 */

import { TitleRow } from "@/components/titles/TitleRow";
import type { TitleCardData } from "@/components/catalog/TitleCard";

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
  if (items.length === 0) return null;

  return (
    <TitleRow
      heading={title}
      subheading={explanation}
      titles={items}
      providerSlugs={providerSlugs}
      country={country}
    />
  );
}
