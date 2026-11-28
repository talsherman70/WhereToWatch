"use client";

/**
 * Optimistic watchlist toggle button.
 * Requires the user to be authenticated.
 * Shows an accessible sign-in prompt for guests.
 */

import { useState, useTransition } from "react";
import Link from "next/link";
import { Bookmark, BookmarkCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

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
      <Button asChild size="lg" variant="outline">
        <Link href="/auth/sign-in" aria-label="Sign in to add to watchlist">
          <Bookmark className="h-4 w-4" aria-hidden="true" /> Sign in to save
        </Link>
      </Button>
    );
  }

  function toggle() {
    startTransition(async () => {
      const next = !watchlisted;
      setWatchlisted(next);
      try {
        const res = await fetch(`/api/me/titles/${titleId}/state`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ watchlisted: next }),
        });
        if (!res.ok) setWatchlisted(!next);
      } catch {
        setWatchlisted(!next);
      }
    });
  }

  return (
    <Button
      size="lg"
      onClick={toggle}
      disabled={isPending}
      aria-pressed={watchlisted}
      aria-label={watchlisted ? "Remove from watchlist" : "Add to watchlist"}
    >
      {watchlisted ? (
        <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Bookmark className="h-4 w-4" aria-hidden="true" />
      )}
      {watchlisted ? "In Watchlist" : "Add to Watchlist"}
    </Button>
  );
}
