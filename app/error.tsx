"use client";

/**
 * Root error boundary.
 *
 * Catches unhandled errors thrown by page components. The root layout
 * (AppHeader, nav) is preserved — only the page content segment is replaced.
 */

import { Button } from "@/components/ui/button";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-20 text-center">
      <span className="text-5xl" aria-hidden="true">💥</span>
      <h1 className="font-display text-4xl">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">
        We couldn&apos;t load this page. This may be a temporary issue.
      </p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
