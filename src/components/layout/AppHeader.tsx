/**
 * AppHeader — persistent site header with logo, search bar, and
 * subscription indicator. Rendered as a server component; SearchBar is
 * a client island.
 */

import Link from "next/link";
import { SearchBar } from "./SearchBar";
import { Suspense } from "react";

const PROVIDER_ABBR: Record<string, string> = {
  netflix: "N",
  prime: "P",
  apple: "A",
  hbo: "M",
};

const PROVIDER_COLORS: Record<string, string> = {
  netflix: "bg-red-700",
  prime: "bg-cyan-700",
  apple: "bg-blue-700",
  hbo: "bg-purple-700",
};

interface Props {
  selectedSlugs: string[];
  country: string;
}

export function AppHeader({ selectedSlugs, country }: Props) {
  const providerSlugsParam = selectedSlugs.join(",");

  return (
    <header className="sticky top-0 z-30 border-b border-gray-800 bg-gray-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-6">
        {/* Logo */}
        <Link
          href={selectedSlugs.length > 0 ? `/?providers=${providerSlugsParam}` : "/"}
          className="shrink-0 text-lg font-bold tracking-tight text-gray-100 hover:text-white"
        >
          WhereToWatch
        </Link>

        {/* Search (client island) */}
        {selectedSlugs.length > 0 && (
          <div className="flex-1">
            <Suspense fallback={<div className="h-9 rounded-lg bg-gray-800 animate-pulse" />}>
              <SearchBar providerSlugs={providerSlugsParam} country={country} />
            </Suspense>
          </div>
        )}

        {/* Provider indicator + manage link */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {selectedSlugs.length > 0 ? (
            <>
              <div className="hidden items-center gap-1 sm:flex" aria-label="Selected services">
                {selectedSlugs.map((slug) => (
                  <span
                    key={slug}
                    className={`flex h-6 w-6 items-center justify-center rounded text-xs font-bold text-white ${PROVIDER_COLORS[slug] ?? "bg-gray-700"}`}
                    title={slug}
                  >
                    {PROVIDER_ABBR[slug] ?? slug[0]?.toUpperCase()}
                  </span>
                ))}
              </div>
              <Link
                href="/onboarding"
                className="rounded px-2 py-1 text-xs text-gray-400 hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                Edit
              </Link>
            </>
          ) : (
            <Link
              href="/onboarding"
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-500"
            >
              Get started
            </Link>
          )}
          <Link
            href="/auth/sign-in"
            className="rounded px-2 py-1 text-xs text-gray-400 hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            Sign in
          </Link>
        </div>
      </div>
    </header>
  );
}
