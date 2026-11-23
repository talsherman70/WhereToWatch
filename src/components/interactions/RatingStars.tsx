"use client";

/**
 * 1–5 star rating picker with optimistic updates.
 * Clicking the current rating removes it (DELETE /api/me/titles/[id]/rating).
 * Requires authentication — shows a sign-in prompt for guests.
 */

import { useState, useTransition } from "react";
import Link from "next/link";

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
        className={[
          "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
          "bg-gray-700 text-gray-300 hover:bg-gray-600 hover:text-gray-100",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500",
        ].join(" ")}
        aria-label="Sign in to rate this title"
      >
        <span aria-hidden="true">★</span>
        Sign in to rate
      </Link>
    );
  }

  const display = hovered ?? stars ?? 0;

  function handleClick(value: 1 | 2 | 3 | 4 | 5) {
    startTransition(async () => {
      if (stars === value) {
        // clicking the current star removes the rating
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
      className="flex items-center gap-0.5"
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
          className={[
            "text-2xl leading-none transition-colors focus-visible:outline-none",
            display >= value ? "text-yellow-400" : "text-gray-600",
            isPending ? "opacity-60 cursor-not-allowed" : "hover:text-yellow-300 cursor-pointer",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          ★
        </button>
      ))}
      {stars !== null && (
        <span className="ml-1.5 text-sm text-gray-400">{stars}/5</span>
      )}
    </div>
  );
}
