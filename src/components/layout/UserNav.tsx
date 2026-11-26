"use client";

/**
 * UserNav — auth-aware navigation fragment.
 *
 * Shows "Sign in" when unauthenticated, or "Account" + "Sign out" when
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
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();

    // Initial session check
    supabase.auth.getSession().then(({ data }) => {
      setIsSignedIn(!!data.session);
    }).catch(() => { /* ignore */ });

    // Subscribe to changes (another tab signs in/out)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setIsSignedIn(!!session);
    });

    return () => { subscription.unsubscribe(); };
  }, []);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      // Clear saved providers first so the next user on this device starts fresh.
      setSelectedSlugs([]);
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.signOut();
    } finally {
      // Hard redirect so the server clears session cookies.
      window.location.href = "/";
    }
  }

  if (!isSignedIn) {
    return (
      <Link
        href="/auth/sign-in"
        className="rounded px-2 py-1 text-xs text-gray-400 hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        Sign in
      </Link>
    );
  }

  return (
    <>
      <Link
        href="/account"
        className="rounded px-2 py-1 text-xs text-gray-400 hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        Account
      </Link>
      <button
        type="button"
        onClick={() => void handleSignOut()}
        disabled={signingOut}
        className="rounded px-2 py-1 text-xs text-gray-400 hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
      >
        {signingOut ? "Signing out…" : "Sign out"}
      </button>
    </>
  );
}
