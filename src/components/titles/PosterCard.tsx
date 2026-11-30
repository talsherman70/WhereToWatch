"use client";

import Image from "next/image";
import Link from "next/link";
import { Bookmark, BookmarkCheck, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { ProviderStack } from "./ProviderBadge";
import type { TitleCardData } from "@/components/catalog/TitleCard";

interface Props {
  title: TitleCardData;
  /** Provider context slugs for URL construction */
  providerSlugs?: string;
  country?: string;
  /** AI reason string shown below the title name */
  reason?: string;
  className?: string;
  priority?: boolean;
  /** Watchlist state; if undefined the button is not rendered */
  saved?: boolean;
  onToggleWatchlist?: () => void;
}

export function PosterCard({
  title,
  providerSlugs = "",
  country = "IL",
  reason,
  className,
  priority = false,
  saved,
  onToggleWatchlist,
}: Props) {
  const year = title.type === "MOVIE" ? title.releaseYear : title.firstAirYear;
  const detailHref = `/titles/${title.id}${providerSlugs ? `?providers=${providerSlugs}&country=${country}` : ""}`;
  const slugs = title.availability.map((a) => a.providerSlug);

  return (
    <div className={cn("group relative", className)}>
      <Link
        href={detailHref}
        className="block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-muted shadow-poster ring-1 ring-border">
          {title.posterUrl ? (
            <Image
              src={title.posterUrl}
              alt={`${title.canonicalTitle} poster`}
              fill
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
              loading={priority ? "eager" : "lazy"}
              className="object-cover transition-transform duration-500 group-hover:scale-105"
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
        </div>
        <div className="mt-2.5 min-w-0 px-0.5">
          <h3 className="truncate text-sm font-semibold">{title.canonicalTitle}</h3>
          <p className="truncate text-xs text-muted-foreground">
            {year} · {title.type === "MOVIE" ? "Movie" : "Series"}
            {title.genres[0] ? ` · ${title.genres[0]}` : ""}
          </p>
          {reason && <p className="mt-1 line-clamp-2 text-xs text-ai">{reason}</p>}
        </div>
      </Link>

      {/* Watchlist toggle — only shown when caller provides state */}
      {onToggleWatchlist !== undefined && (
        <button
          type="button"
          onClick={onToggleWatchlist}
          aria-pressed={saved}
          aria-label={
            saved
              ? `Remove ${title.canonicalTitle} from watchlist`
              : `Add ${title.canonicalTitle} to watchlist`
          }
          className={cn(
            "absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-background/70 backdrop-blur transition hover:bg-background focus-visible:outline-2 focus-visible:outline-ring",
            saved ? "text-primary" : "text-foreground",
          )}
        >
          {saved ? (
            <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Bookmark className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}

export function PosterSkeleton() {
  return (
    <div aria-hidden="true">
      <div className="aspect-[2/3] animate-pulse rounded-xl bg-muted" />
      <div className="mt-2.5 h-3 w-3/4 animate-pulse rounded bg-muted" />
      <div className="mt-1.5 h-2.5 w-1/2 animate-pulse rounded bg-muted" />
    </div>
  );
}
