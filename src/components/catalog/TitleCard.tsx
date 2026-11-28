/**
 * TitleCard — grid card displaying poster, title, year, type badge,
 * genre tags, and provider availability badges.
 */

import Image from "next/image";
import Link from "next/link";
import { Star } from "lucide-react";
import { ProviderStack } from "@/components/titles/ProviderBadge";
import { cn } from "@/lib/utils";

export interface TitleCardData {
  id: string;
  type: "MOVIE" | "SERIES";
  canonicalTitle: string;
  originalTitle: string | null;
  releaseYear: number | null;
  firstAirYear: number | null;
  seasonCount: number | null;
  runtime: number | null;
  posterUrl: string | null;
  rating: number | null;
  genres: string[];
  availability: {
    providerId: string;
    providerSlug: string;
    status: "VERIFIED" | "STALE";
    scope: "TITLE" | "SEASON";
    /** ISO string or Date — converted to string for display */
    checkedAt: Date | string;
    warning?: string;
  }[];
}

interface Props {
  title: TitleCardData;
  providerSlugs: string;
  country: string;
  className?: string;
}

export function TitleCard({ title, providerSlugs, country, className }: Props) {
  const year = title.type === "MOVIE" ? title.releaseYear : title.firstAirYear;
  const detailHref = `/titles/${title.id}?providers=${providerSlugs}&country=${country}`;
  const slugs = title.availability.map((a) => a.providerSlug);
  const hasStale = title.availability.some((a) => a.status === "STALE");

  return (
    <Link
      href={detailHref}
      className={cn(
        "group relative block overflow-hidden rounded-xl bg-card ring-1 ring-border transition hover:ring-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      aria-label={`${title.canonicalTitle}${year ? `, ${year}` : ""} — ${title.type === "MOVIE" ? "Movie" : "Series"}`}
    >
      {/* Poster */}
      <div className="relative aspect-[2/3] w-full bg-muted">
        {title.posterUrl ? (
          <Image
            src={title.posterUrl}
            alt={`Poster for ${title.canonicalTitle}`}
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
            className="object-cover transition-transform duration-500 group-hover:scale-105"
            unoptimized={false}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <span className="text-5xl">🎬</span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-fade-b opacity-90" />
        <div className="absolute bottom-2 left-2 right-2 flex items-end justify-between gap-2">
          {slugs.length > 0 && <ProviderStack slugs={slugs} />}
          {title.rating != null && (
            <span className="inline-flex items-center gap-1 rounded-md bg-background/70 px-1.5 py-0.5 text-xs font-semibold backdrop-blur">
              <Star className="h-3 w-3 fill-primary text-primary" aria-hidden="true" />
              {title.rating.toFixed(1)}
            </span>
          )}
        </div>
        {hasStale && (
          <span
            className="absolute right-2 top-2 rounded-md bg-amber-500/80 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-background backdrop-blur"
            title="Availability may be outdated"
          >
            Stale
          </span>
        )}
      </div>

      {/* Info */}
      <div className="mt-2.5 min-w-0 px-0.5 pb-2">
        <h3 className="truncate text-sm font-semibold">{title.canonicalTitle}</h3>
        <p className="truncate text-xs text-muted-foreground">
          {year} · {title.type === "MOVIE" ? "Movie" : "Series"}
          {title.genres[0] ? ` · ${title.genres[0]}` : ""}
          {title.type === "SERIES" && title.seasonCount ? ` · ${title.seasonCount}S` : ""}
          {title.type === "MOVIE" && title.runtime ? ` · ${title.runtime}m` : ""}
        </p>
      </div>
    </Link>
  );
}
