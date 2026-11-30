"use client";

import { useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PosterCard } from "./PosterCard";
import type { TitleCardData } from "@/components/catalog/TitleCard";

interface Props {
  heading: string;
  subheading?: string;
  titles: TitleCardData[];
  providerSlugs?: string;
  country?: string;
  reasons?: Record<string, string>;
  action?: ReactNode;
}

export function TitleRow({
  heading,
  subheading,
  titles,
  providerSlugs,
  country,
  reasons,
  action,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) =>
    ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: "smooth" });

  return (
    <section className="py-6" aria-label={heading}>
      <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
        <div className="min-w-0">
          <h2 className="truncate font-display text-3xl tracking-tight md:text-4xl">{heading}</h2>
          {subheading && <p className="mt-1 text-sm text-muted-foreground">{subheading}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {action}
          <button
            type="button"
            onClick={() => scroll(-1)}
            aria-label={`Scroll ${heading} left`}
            className="hidden h-9 w-9 place-items-center rounded-full border border-border hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring md:grid"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => scroll(1)}
            aria-label={`Scroll ${heading} right`}
            className="hidden h-9 w-9 place-items-center rounded-full border border-border hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring md:grid"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        ref={ref}
        className="scrollbar-none -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-2 md:-mx-8 md:scroll-px-8 md:px-8"
      >
        {titles.map((t) => (
          <PosterCard
            key={t.id}
            title={t}
            providerSlugs={providerSlugs}
            country={country}
            reason={reasons?.[t.id]}
            className="w-36 shrink-0 snap-start sm:w-44 lg:w-48"
          />
        ))}
      </div>
    </section>
  );
}
