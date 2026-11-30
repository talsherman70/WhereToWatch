"use client";

/**
 * Watched and Hidden toggle buttons for a title.
 * Hidden toggles are only shown after the user marks a title as watched,
 * or when it is already hidden (so they can un-hide it).
 * Requires authentication — shows a sign-in prompt for guests.
 */

import { useState, useTransition } from "react";
import Link from "next/link";
import { Eye, EyeOff, EyeOff as Hide } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface TitleStateBarProps {
  titleId: string;
  initialWatched: boolean;
  initialHidden: boolean;
  /** Pass null when user is not authenticated */
  userId: string | null;
}

export function TitleStateBar({
  titleId,
  initialWatched,
  initialHidden,
  userId,
}: TitleStateBarProps) {
  const [watched, setWatched] = useState(initialWatched);
  const [hidden, setHidden] = useState(initialHidden);
  const [isPending, startTransition] = useTransition();

  if (!userId) {
    return (
      <Button asChild size="lg" variant="outline">
        <Link href="/auth/sign-in" aria-label="Sign in to track watched status">
          <Eye className="h-4 w-4" aria-hidden="true" /> Sign in to track
        </Link>
      </Button>
    );
  }

  async function patchState(patch: { watched?: boolean; hidden?: boolean }) {
    const res = await fetch(`/api/me/titles/${titleId}/state`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    return res.ok;
  }

  function toggleWatched() {
    startTransition(async () => {
      const next = !watched;
      setWatched(next);
      const ok = await patchState({ watched: next });
      if (!ok) setWatched(!next);
    });
  }

  function toggleHidden() {
    startTransition(async () => {
      const next = !hidden;
      setHidden(next);
      const ok = await patchState({ hidden: next });
      if (!ok) setHidden(!next);
    });
  }

  const showHiddenToggle = watched || hidden;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="lg"
        variant="outline"
        onClick={toggleWatched}
        disabled={isPending}
        aria-pressed={watched}
        aria-label={watched ? "Mark as unwatched" : "Mark as watched"}
        className={cn(watched && "border-primary/50 bg-primary/10 text-primary hover:bg-primary/20")}
      >
        {watched ? (
          <Eye className="h-4 w-4" aria-hidden="true" />
        ) : (
          <EyeOff className="h-4 w-4" aria-hidden="true" />
        )}
        {watched ? "Watched" : "Mark Watched"}
      </Button>

      {showHiddenToggle && (
        <Button
          size="lg"
          variant="outline"
          onClick={toggleHidden}
          disabled={isPending}
          aria-pressed={hidden}
          aria-label={hidden ? "Show this title again" : "Hide this title from browse"}
          className={cn(hidden && "border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/20")}
        >
          <Hide className="h-4 w-4" aria-hidden="true" />
          {hidden ? "Hidden" : "Hide"}
        </Button>
      )}
    </div>
  );
}
