/**
 * Loading skeleton for the title detail page while RSC data fetches in flight.
 */
export default function TitleDetailLoading() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 md:px-8">
      {/* Backdrop skeleton */}
      <div className="mb-8 aspect-video w-full animate-pulse rounded-xl bg-muted" />
      <div className="flex flex-col gap-6 md:flex-row">
        {/* Poster */}
        <div className="aspect-[2/3] w-32 shrink-0 animate-pulse rounded-xl bg-muted md:w-48" />
        {/* Info */}
        <div className="flex-1 space-y-3">
          <div className="h-8 w-2/3 animate-pulse rounded bg-muted" />
          <div className="h-4 w-1/3 animate-pulse rounded bg-muted" />
          <div className="mt-4 space-y-2">
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
            <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
          </div>
          <div className="mt-6 flex gap-3">
            <div className="h-9 w-28 animate-pulse rounded-full bg-muted" />
            <div className="h-9 w-28 animate-pulse rounded-full bg-muted" />
          </div>
        </div>
      </div>
    </div>
  );
}
