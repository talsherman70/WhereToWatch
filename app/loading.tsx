import { TitleGridSkeleton } from "../src/components/catalog/TitleSkeleton";

/**
 * Root-level loading UI shown by Next.js while the home page (or any
 * unmatched route) is streaming its RSC payload. Matches the browse grid
 * layout so the transition is seamless.
 */
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-4 md:px-8">
      <div className="sticky top-16 z-30 -mx-4 border-b border-border/60 bg-background/80 px-4 py-3 backdrop-blur-xl md:-mx-8 md:px-8">
        <div className="h-8 w-24 animate-pulse rounded bg-muted" />
      </div>
      <div className="py-6">
        <TitleGridSkeleton />
      </div>
    </div>
  );
}
