/** Loading skeleton that matches TitleCard dimensions. */
export function TitleSkeleton() {
  return (
    <div aria-hidden="true">
      <div className="aspect-[2/3] animate-pulse rounded-xl bg-muted" />
      <div className="mt-2.5 h-3 w-3/4 animate-pulse rounded bg-muted" />
      <div className="mt-1.5 h-2.5 w-1/2 animate-pulse rounded bg-muted" />
    </div>
  );
}

export function TitleGridSkeleton({ count = 20 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
      {Array.from({ length: count }).map((_, i) => (
        <TitleSkeleton key={i} />
      ))}
    </div>
  );
}
