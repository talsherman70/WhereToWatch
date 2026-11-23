"use client";

/**
 * Watched and Hidden toggle buttons for a title.
 * Hidden toggles are only shown after the user marks a title as watched,
 * or when it is already hidden (so they can un-hide it).
 * Requires authentication — shows a sign-in prompt for guests.
 */

import { useState, useTransition } from "react";
import Link from "next/link";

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
      <Link
        href="/auth/sign-in"
        className={[
          "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
          "bg-gray-700 text-gray-300 hover:bg-gray-600 hover:text-gray-100",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500",
        ].join(" ")}
        aria-label="Sign in to track watched status"
      >
        <span aria-hidden="true">○</span>
        Sign in to track
      </Link>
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
    <div className="flex items-center gap-2 flex-wrap">
      <button
        onClick={toggleWatched}
        disabled={isPending}
        aria-label={watched ? "Mark as unwatched" : "Mark as watched"}
        className={[
          "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
          watched
            ? "bg-green-700 text-white hover:bg-green-800 focus-visible:outline-green-600"
            : "bg-gray-700 text-gray-100 hover:bg-gray-600 focus-visible:outline-gray-500",
          isPending ? "opacity-60 cursor-not-allowed" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <span aria-hidden="true">{watched ? "✓" : "○"}</span>
        {watched ? "Watched" : "Mark Watched"}
      </button>

      {showHiddenToggle && (
        <button
          onClick={toggleHidden}
          disabled={isPending}
          aria-label={hidden ? "Show this title again" : "Hide this title from browse"}
          className={[
            "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
            "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
            hidden
              ? "bg-red-800 text-white hover:bg-red-900 focus-visible:outline-red-700"
              : "bg-gray-700 text-gray-100 hover:bg-gray-600 focus-visible:outline-gray-500",
            isPending ? "opacity-60 cursor-not-allowed" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <span aria-hidden="true">{hidden ? "✗" : "—"}</span>
          {hidden ? "Hidden" : "Hide"}
        </button>
      )}
    </div>
  );
}
