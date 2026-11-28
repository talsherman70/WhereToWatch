/**
 * AppHeader — persistent site header with logo and nav.
 *
 * The outer shell is a server component for fast SSR and stable layout.
 * AppHeaderNav is a client island that reads selectedSlugs from ProviderContext
 * so provider pills and nav update reactively after onboarding completes.
 */

import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import { AppHeaderNav } from "./AppHeaderNav";

interface Props {
  country: string;
}

export function AppHeader({ country }: Props) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/75 backdrop-blur-xl">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:rounded focus:bg-primary focus:px-3 focus:py-1 focus:text-primary-foreground"
      >
        Skip to content
      </a>
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-4 md:px-8">
        <Link
          href="/"
          aria-label="WhereToWatch home"
          className="shrink-0 rounded focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Logo />
        </Link>
        <AppHeaderNav country={country} />
      </div>
    </header>
  );
}
