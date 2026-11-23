"use client";

/**
 * Optimistic watchlist toggle button.
 * Requires the user to be authenticated.
 * Shows an accessible sign-in prompt for guests.
 */

import { useState, useTransition } from "react";
import Link from "next/link";

interface WatchlistButtonProps {
  titleId: string;
  initialWatchlisted: boolean;
  /** Pass null when user is not authenticated */
  userId: string | null;
}

export function WatchlistButton({ titleId, initialWatchlisted, userId }: WatchlistButtonProps) {
  const [watchlisted, setWatchlisted] = useState(initialWatchlisted);
  const [isPending, startTransition] = useTransition();

  if (!userId) {
    return (
      <Link
        href="/auth/sign-in"
        className={[
          "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
          "bg-gray-700 text-gray-300 hover:bg-gray-600 hover:text-gray-100",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500",
        ].join(" ")}
        aria-label="Sign in to add to watchlist"
      >
        <span aria-hidden="true">+</span>
        Watchlist
      </Link>
    );
  }

  function toggle() {
    startTransition(async () => {
      const next = !watchlisted;
      setWatchlisted(next); // optimistic
      try {
        const res = await fetch(`/api/me/titles/${titleId}/state`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ watchlisted: next }),
        });
        if (!res.ok) {
          setWatchlisted(!next); // rollback
        }
      } catch {
        setWatchlisted(!next); // rollback
      }
    });
  }

  return (
    <button
      onClick={toggle}
      disabled={isPending}
      aria-label={watchlisted ? "Remove from watchlist" : "Add to watchlist"}
      className={[
        "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
        watchlisted
          ? "bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-indigo-600"
          : "bg-gray-700 text-gray-100 hover:bg-gray-600 focus-visible:outline-gray-500",
        isPending ? "opacity-60 cursor-not-allowed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span aria-hidden="true">{watchlisted ? "✓" : "+"}</span>
      {watchlisted ? "In Watchlist" : "Watchlist"}
    </button>
  );
}
