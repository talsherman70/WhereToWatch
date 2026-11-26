/**
 * AppHeader — persistent site header with logo and nav.
 *
 * The outer shell is a server component for fast SSR and stable layout.
 * AppHeaderNav is a client island that reads selectedSlugs from ProviderContext
 * so the search bar and provider pills update reactively after onboarding
 * completes via router.push() — the shared RootLayout is NOT re-rendered during
 * client-side navigation, so a server-prop approach would leave the nav stale.
 */

import Link from "next/link";
import { AppHeaderNav } from "./AppHeaderNav";

interface Props {
  country: string;
}

export function AppHeader({ country }: Props) {
  return (
    <header className="sticky top-0 z-30 border-b border-gray-800 bg-gray-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="shrink-0 text-lg font-bold tracking-tight text-gray-100 hover:text-white"
        >
          WhereToWatch
        </Link>
        <AppHeaderNav country={country} />
      </div>
    </header>
  );
}
