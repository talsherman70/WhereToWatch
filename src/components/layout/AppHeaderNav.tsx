"use client";

/**
 * AppHeaderNav — client island for the header's dynamic nav content.
 *
 * Reads selectedSlugs from ProviderContext so it re-renders reactively
 * when the user completes onboarding (router.push from ProviderSelector
 * does not re-execute the shared RootLayout, so a server-prop approach
 * would leave the nav stale — this client component avoids that).
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bookmark, Compass, Search } from "lucide-react";
import { Suspense } from "react";
import { cn } from "@/lib/utils";
import { SearchBar } from "./SearchBar";
import { UserNav } from "./UserNav";
import { useProviders } from "../../context/providers-context";

const PROVIDER_COLORS: Record<string, string> = {
  netflix: "bg-provider-netflix",
  prime: "bg-provider-prime",
  apple: "bg-provider-appletv",
  hbo: "bg-provider-hbomax",
};

const PROVIDER_ABBR: Record<string, string> = {
  netflix: "N",
  prime: "P",
  apple: "A",
  hbo: "M",
};

const NAV = [
  { href: "/", label: "Discover", icon: Compass, exact: true },
  { href: "/search", label: "Search", icon: Search, exact: false },
  { href: "/watchlist", label: "Watchlist", icon: Bookmark, exact: false },
] as const;

interface Props {
  country: string;
}

export function AppHeaderNav({ country }: Props) {
  const { selectedSlugs } = useProviders();
  const pathname = usePathname();
  const providerSlugsParam = selectedSlugs.join(",");

  return (
    <>
      {/* Desktop nav links */}
      <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
        {NAV.map((n) => {
          const active = n.exact ? pathname === n.href : pathname.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              className={cn(
                "rounded-full px-3 py-1.5 text-sm font-medium transition hover:text-foreground",
                active
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground",
              )}
              aria-current={active ? "page" : undefined}
            >
              {n.label}
            </Link>
          );
        })}
      </nav>

      {/* Search bar (shown when providers selected) */}
      {selectedSlugs.length > 0 && (
        <div className="hidden flex-1 md:block">
          <Suspense fallback={<div className="h-9 animate-pulse rounded-lg bg-secondary" />}>
            <SearchBar providerSlugs={providerSlugsParam} country={country} />
          </Suspense>
        </div>
      )}

      {/* Right side: provider pills + user nav */}
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {selectedSlugs.length > 0 ? (
          <Link
            href="/onboarding"
            className="hidden items-center gap-2 rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground sm:flex"
            aria-label="Manage your services"
          >
            <span className="flex items-center gap-0.5">
              {selectedSlugs.map((slug) => (
                <span
                  key={slug}
                  className={cn(
                    "flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold text-white",
                    PROVIDER_COLORS[slug] ?? "bg-secondary",
                  )}
                  title={slug}
                >
                  {PROVIDER_ABBR[slug] ?? slug[0]?.toUpperCase()}
                </span>
              ))}
            </span>
            <span>{selectedSlugs.length} services</span>
          </Link>
        ) : (
          <Link
            href="/onboarding"
            className="rounded-full bg-foreground px-4 py-1.5 text-sm font-semibold text-background transition hover:bg-primary"
          >
            Get started
          </Link>
        )}
        <UserNav />
      </div>
    </>
  );
}
