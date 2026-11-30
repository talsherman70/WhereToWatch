"use client";

/**
 * UserNav — auth-aware navigation fragment.
 *
 * Shows "Sign in" when unauthenticated, or avatar + "Sign out" when
 * the user has an active session. Uses the Supabase browser client so it
 * can subscribe to auth state changes (sign-in/sign-out in another tab).
 *
 * On sign-out:
 *   1. Clears sd_providers cookie and localStorage (prevents stale cookie
 *      leaking to the next user on the same browser).
 *   2. Calls supabase.auth.signOut() to invalidate the session.
 *   3. Hard-redirects to / (server re-reads empty cookie → onboarding).
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { createSupabaseBrowserClient } from "../../lib/supabase/client";
import { useProviders } from "../../context/providers-context";

export function UserNav() {
  const { setSelectedSlugs } = useProviders();
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [userInitial, setUserInitial] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();

    supabase.auth.getSession().then(({ data }) => {
      setIsSignedIn(!!data.session);
      const name = data.session?.user.user_metadata?.full_name as string | undefined;
      if (name) setUserInitial(name[0]?.toUpperCase() ?? null);
    }).catch(() => { /* ignore */ });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setIsSignedIn(!!session);
      const name = session?.user.user_metadata?.full_name as string | undefined;
      setUserInitial(name ? (name[0]?.toUpperCase() ?? null) : null);
    });

    return () => { subscription.unsubscribe(); };
  }, []);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      setSelectedSlugs([]);
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.signOut();
    } finally {
      window.location.href = "/";
    }
  }

  if (!isSignedIn) {
    return (
      <Link
        href="/auth/sign-in"
        className="rounded-full bg-foreground px-4 py-1.5 text-sm font-semibold text-background transition hover:bg-primary"
      >
        Sign in
      </Link>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Link
        href="/account"
        className="grid h-9 w-9 place-items-center rounded-full bg-gradient-ai text-sm font-bold text-primary-foreground"
        aria-label="Account"
      >
        {userInitial ?? "U"}
      </Link>
      <button
        type="button"
        onClick={() => void handleSignOut()}
        disabled={signingOut}
        className="hidden rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:text-foreground disabled:opacity-60 md:block"
      >
        {signingOut ? "Signing out…" : "Sign out"}
      </button>
    </div>
  );
}
