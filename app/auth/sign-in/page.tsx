"use client";

/**
 * Sign-in page — Supabase Auth email/password.
 *
 * On success:
 *   1. Fetches saved provider slugs from /api/auth/restore-session.
 *   2. Writes them to the sd_providers cookie + localStorage so the homepage
 *      does not bounce the returning user to onboarding.
 *   3. Hard-redirects to / (server re-reads cookie on the new render).
 *
 * Account-switching safety: on successful sign-in, slugs from the previous
 * user's localStorage are overwritten (or cleared for a new user with no
 * saved subscriptions).
 */

import { useState } from "react";
import Link from "next/link";
import { createSupabaseBrowserClient } from "../../../src/lib/supabase/client";
import { useProviders } from "../../../src/context/providers-context";
import {
  GUEST_PROVIDERS_COOKIE,
  GUEST_PROVIDERS_MAX_AGE,
  serializeGuestProviderCookie,
} from "../../../src/lib/guest-context";

/** Map known Supabase auth error messages to user-friendly text. */
function friendlyError(msg: string): { message: string; isEmailUnconfirmed: boolean } {
  const lower = msg.toLowerCase();
  if (lower.includes("invalid login credentials") || lower.includes("invalid credentials")) {
    return { message: "Incorrect email or password.", isEmailUnconfirmed: false };
  }
  if (lower.includes("email not confirmed") || lower.includes("not confirmed")) {
    return {
      message: "Your email address has not been confirmed.",
      isEmailUnconfirmed: true,
    };
  }
  if (lower.includes("too many requests") || lower.includes("rate limit")) {
    return { message: "Too many attempts. Please wait a moment and try again.", isEmailUnconfirmed: false };
  }
  return { message: msg, isEmailUnconfirmed: false };
}

export default function SignInPage() {
  const { setSelectedSlugs } = useProviders();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isEmailUnconfirmed, setIsEmailUnconfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resendState, setResendState] = useState<"idle" | "sending" | "sent">("idle");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsEmailUnconfirmed(false);
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: authError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (authError) {
        const { message, isEmailUnconfirmed: unconfirmed } = friendlyError(authError.message);
        setError(message);
        setIsEmailUnconfirmed(unconfirmed);
        return;
      }

      // Restore saved provider subscriptions so the homepage does not redirect
      // the returning user to onboarding.
      try {
        const res = await fetch("/api/auth/restore-session");
        if (res.ok) {
          const data = (await res.json()) as { slugs: string[] };
          const slugs = Array.isArray(data.slugs) ? data.slugs : [];
          if (slugs.length > 0) {
            // Overwrite cookie + context with the user's saved subscriptions.
            setSelectedSlugs(slugs);
            document.cookie = `${GUEST_PROVIDERS_COOKIE}=${serializeGuestProviderCookie(slugs)};path=/;max-age=${GUEST_PROVIDERS_MAX_AGE};SameSite=Lax`;
          } else {
            // No saved subscriptions — always clear any existing cookie.
            // Preserving it would leak a previous user's selection when two
            // accounts share the same browser (account-switching safety).
            // The home page will redirect to /onboarding; ProviderSelector
            // saves the new selection to the DB for future sign-ins.
            document.cookie = `${GUEST_PROVIDERS_COOKIE}=;path=/;max-age=0;SameSite=Lax`;
            localStorage.removeItem(GUEST_PROVIDERS_COOKIE);
          }
        }
      } catch {
        // Non-fatal: preserve existing cookie and proceed to home page.
      }

      // Hard redirect so the server re-reads the updated session and cookie.
      window.location.href = "/";
    } finally {
      setLoading(false);
    }
  }

  async function handleResendConfirmation() {
    if (!email || resendState !== "idle") return;
    setResendState("sending");
    try {
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.resend({ type: "signup", email });
      setResendState("sent");
    } catch {
      setResendState("idle");
    }
  }

  return (
    <div className="mx-auto mt-20 max-w-sm space-y-6">
      <h1 className="text-2xl font-bold text-gray-100">Sign in</h1>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label htmlFor="email" className="mb-1 block text-sm text-gray-400">
            Email
          </label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            disabled={loading}
            className="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
          />
        </div>

        <div>
          <label htmlFor="password" className="mb-1 block text-sm text-gray-400">
            Password
          </label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
            disabled={loading}
            className="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
          />
        </div>

        {error && (
          <div role="alert" className="rounded-lg bg-red-900/30 border border-red-700 p-3">
            <p className="text-sm text-red-400">{error}</p>
            {isEmailUnconfirmed && (
              <div className="mt-2">
                <p className="text-xs text-red-300">
                  Please check your inbox for a confirmation link.
                </p>
                {resendState === "idle" && (
                  <button
                    type="button"
                    onClick={() => void handleResendConfirmation()}
                    className="mt-1 text-xs text-blue-400 underline hover:text-blue-300"
                  >
                    Resend confirmation email
                  </button>
                )}
                {resendState === "sending" && (
                  <span className="mt-1 text-xs text-gray-400">Sending…</span>
                )}
                {resendState === "sent" && (
                  <span className="mt-1 text-xs text-green-400">Confirmation email sent.</span>
                )}
              </div>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading && (
            <svg
              className="h-4 w-4 animate-spin"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
          )}
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>

      <p className="text-center text-sm text-gray-500">
        No account?{" "}
        <Link href="/auth/sign-up" className="text-blue-400 hover:text-blue-300">
          Create one
        </Link>
      </p>
      <p className="text-center text-sm text-gray-500">
        <Link href="/" className="text-gray-400 hover:text-gray-200">
          Continue as guest
        </Link>
      </p>
    </div>
  );
}
