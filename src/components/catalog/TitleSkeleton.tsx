/** Loading skeleton that matches TitleCard dimensions. */
export function TitleSkeleton() {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg bg-gray-900 ring-1 ring-gray-800 animate-pulse">
      <div className="aspect-[2/3] w-full bg-gray-800" />
      <div className="flex flex-col gap-2 p-3">
        <div className="h-4 w-3/4 rounded bg-gray-800" />
        <div className="h-3 w-1/2 rounded bg-gray-800" />
        <div className="h-3 w-1/3 rounded bg-gray-800" />
        <div className="mt-2 flex gap-1">
          <div className="h-5 w-14 rounded bg-gray-800" />
          <div className="h-5 w-14 rounded bg-gray-800" />
        </div>
      </div>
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
