"use client";

/**
 * AppHeaderNav — client island for the header's dynamic nav content.
 *
 * Reads selectedSlugs from ProviderContext so it re-renders reactively
 * when the user completes onboarding (router.push from ProviderSelector
 * does not re-execute the shared RootLayout, so AppHeader's server-rendered
 * selectedSlugs prop would stay stale — this client component avoids that).
 */

import Link from "next/link";
import { Suspense } from "react";
import { SearchBar } from "./SearchBar";
import { UserNav } from "./UserNav";
import { useProviders } from "../../context/providers-context";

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
  country: string;
}

export function AppHeaderNav({ country }: Props) {
  const { selectedSlugs } = useProviders();
  const providerSlugsParam = selectedSlugs.join(",");

  return (
    <>
      {selectedSlugs.length > 0 && (
        <div className="flex-1">
          <Suspense fallback={<div className="h-9 rounded-lg bg-gray-800 animate-pulse" />}>
            <SearchBar providerSlugs={providerSlugsParam} country={country} />
          </Suspense>
        </div>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {selectedSlugs.length > 0 ? (
          <>
            <div className="hidden items-center gap-1 sm:flex" aria-label="Selected services">
              {selectedSlugs.map((slug) => (
                <span
                  key={slug}
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white ${PROVIDER_COLORS[slug] ?? "bg-gray-600"}`}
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
        <UserNav />
      </div>
    </>
  );
}
