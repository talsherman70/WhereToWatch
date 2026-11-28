"use client";

/**
 * 1–5 star rating picker with optimistic updates.
 * Clicking the current rating removes it (DELETE /api/me/titles/[id]/rating).
 * Requires authentication — shows a sign-in prompt for guests.
 */

import { useState, useTransition } from "react";
import Link from "next/link";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";

interface RatingStarsProps {
  titleId: string;
  initialStars: number | null;
  /** Pass null when user is not authenticated */
  userId: string | null;
}

const STAR_LABELS: Record<number, string> = {
  1: "1 star — not for me",
  2: "2 stars — below average",
  3: "3 stars — average",
  4: "4 stars — good",
  5: "5 stars — excellent",
};

export function RatingStars({ titleId, initialStars, userId }: RatingStarsProps) {
  const [stars, setStars] = useState<number | null>(initialStars);
  const [hovered, setHovered] = useState<number | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!userId) {
    return (
      <Link
        href="/auth/sign-in"
        className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
        aria-label="Sign in to rate this title"
      >
        <Star className="h-4 w-4" aria-hidden="true" /> Sign in to rate
      </Link>
    );
  }

  const display = hovered ?? stars ?? 0;

  function handleClick(value: 1 | 2 | 3 | 4 | 5) {
    startTransition(async () => {
      if (stars === value) {
        setStars(null);
        try {
          const res = await fetch(`/api/me/titles/${titleId}/rating`, { method: "DELETE" });
          if (!res.ok) setStars(value);
        } catch {
          setStars(value);
        }
      } else {
        const prev = stars;
        setStars(value);
        try {
          const res = await fetch(`/api/me/titles/${titleId}/rating`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ stars: value }),
          });
          if (!res.ok) setStars(prev);
        } catch {
          setStars(prev);
        }
      }
    });
  }

  return (
    <div
      className="flex items-center gap-1"
      onMouseLeave={() => setHovered(null)}
      aria-label={stars ? `Rated ${stars} out of 5 stars` : "Rate this title"}
    >
      {([1, 2, 3, 4, 5] as const).map((value) => (
        <button
          key={value}
          onClick={() => handleClick(value)}
          onMouseEnter={() => setHovered(value)}
          disabled={isPending}
          aria-label={STAR_LABELS[value]}
          className={cn(
            "transition-colors focus-visible:outline-none",
            display >= value ? "text-primary" : "text-muted",
            isPending ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:text-primary/80",
          )}
        >
          <Star
            className="h-6 w-6"
            aria-hidden="true"
            fill={display >= value ? "currentColor" : "none"}
          />
        </button>
      ))}
      {stars !== null && (
        <span className="ml-1 text-sm text-muted-foreground">{stars}/5</span>
      )}
    </div>
  );
}
