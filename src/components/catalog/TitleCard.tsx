/**
 * TitleCard — grid card displaying poster, title, year, type badge,
 * genre tags, and provider availability badges.
 */

import Image from "next/image";
import Link from "next/link";
import { AvailabilityBadge } from "./AvailabilityBadge";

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

// Provider slug → display name mapping (matches seed-providers data)
const PROVIDER_NAMES: Record<string, string> = {
  netflix: "Netflix",
  prime: "Prime",
  apple: "Apple TV+",
  hbo: "Max",
};

interface Props {
  title: TitleCardData;
  providerSlugs: string; // comma-separated, for linking back to context
  country: string;
}

export function TitleCard({ title, providerSlugs, country }: Props) {
  const year = title.type === "MOVIE" ? title.releaseYear : title.firstAirYear;
  const detailHref = `/titles/${title.id}?providers=${providerSlugs}&country=${country}`;

  return (
    <Link
      href={detailHref}
      className="group flex flex-col overflow-hidden rounded-lg bg-gray-900 ring-1 ring-gray-800 transition-shadow hover:ring-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-label={`${title.canonicalTitle}${year ? `, ${year}` : ""} — ${title.type === "MOVIE" ? "Movie" : "Series"}`}
    >
      {/* Poster */}
      <div className="relative aspect-[2/3] w-full bg-gray-800">
        {title.posterUrl ? (
          <Image
            src={title.posterUrl}
            alt={`Poster for ${title.canonicalTitle}`}
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
            className="object-cover transition-opacity group-hover:opacity-90"
            unoptimized={false}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-gray-600">
            <span className="text-5xl">🎬</span>
          </div>
        )}
        {/* Type badge */}
        <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-gray-300">
          {title.type === "MOVIE" ? "Movie" : "Series"}
        </span>
      </div>

      {/* Info */}
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-gray-100">
          {title.canonicalTitle}
        </h3>

        <div className="flex items-center gap-1 text-xs text-gray-400">
          {year && <span>{year}</span>}
          {title.type === "SERIES" && title.seasonCount != null && title.seasonCount > 0 && (
            <>
              <span>·</span>
              <span>
                {title.seasonCount} season{title.seasonCount !== 1 ? "s" : ""}
              </span>
            </>
          )}
          {title.type === "MOVIE" && title.runtime != null && (
            <>
              <span>·</span>
              <span>{title.runtime} min</span>
            </>
          )}
          {title.rating != null && (
            <>
              <span>·</span>
              <span>★ {title.rating.toFixed(1)}</span>
            </>
          )}
        </div>

        {title.genres.length > 0 && (
          <p className="line-clamp-1 text-xs text-gray-500">{title.genres.slice(0, 3).join(" · ")}</p>
        )}

        {/* Provider badges */}
        <div className="mt-auto flex flex-wrap gap-1 pt-1">
          {title.availability.map((a) => (
            <AvailabilityBadge
              key={a.providerId}
              providerSlug={a.providerSlug}
              displayName={PROVIDER_NAMES[a.providerSlug] ?? a.providerSlug}
              status={a.status}
              warning={a.warning}
            />
          ))}
        </div>
      </div>
    </Link>
  );
}
