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
import { Logo } from "../../../src/components/brand/Logo";
import { Button } from "../../../src/components/ui/button";
import { createSupabaseBrowserClient } from "../../../src/lib/supabase/client";
import { useProviders } from "../../../src/context/providers-context";
import {
  GUEST_PROVIDERS_COOKIE,
  GUEST_PROVIDERS_MAX_AGE,
  serializeGuestProviderCookie,
} from "../../../src/lib/guest-context";

function friendlyError(msg: string): { message: string; isEmailUnconfirmed: boolean } {
  const lower = msg.toLowerCase();
  if (lower.includes("invalid login credentials") || lower.includes("invalid credentials")) {
    return { message: "Incorrect email or password.", isEmailUnconfirmed: false };
  }
  if (lower.includes("email not confirmed") || lower.includes("not confirmed")) {
    return { message: "Your email address has not been confirmed.", isEmailUnconfirmed: true };
  }
  if (lower.includes("too many requests") || lower.includes("rate limit")) {
    return { message: "Too many attempts. Please wait a moment and try again.", isEmailUnconfirmed: false };
  }
  return { message: msg, isEmailUnconfirmed: false };
}

const INPUT_CLASS =
  "h-11 w-full rounded-xl border border-input bg-card px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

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
      const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
      if (authError) {
        const { message, isEmailUnconfirmed: unconfirmed } = friendlyError(authError.message);
        setError(message);
        setIsEmailUnconfirmed(unconfirmed);
        return;
      }

      try {
        const res = await fetch("/api/auth/restore-session");
        if (res.ok) {
          const data = (await res.json()) as { slugs: string[] };
          const slugs = Array.isArray(data.slugs) ? data.slugs : [];
          if (slugs.length > 0) {
            setSelectedSlugs(slugs);
            document.cookie = `${GUEST_PROVIDERS_COOKIE}=${serializeGuestProviderCookie(slugs)};path=/;max-age=${GUEST_PROVIDERS_MAX_AGE};SameSite=Lax`;
          } else {
            document.cookie = `${GUEST_PROVIDERS_COOKIE}=;path=/;max-age=0;SameSite=Lax`;
            localStorage.removeItem(GUEST_PROVIDERS_COOKIE);
          }
        }
      } catch {
        // Non-fatal: preserve existing cookie and proceed.
      }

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
    <div className="flex min-h-[80vh] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md animate-fade-up">
        <Link href="/" aria-label="WhereToWatch home" className="inline-block mb-8">
          <Logo />
        </Link>

        <h1 className="font-display text-5xl tracking-tight">Sign in</h1>
        <p className="mt-2 text-muted-foreground">
          Welcome back. Sign in to access your watchlist and preferences.
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-8 space-y-5">
          <div>
            <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-muted-foreground">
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
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-muted-foreground">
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
              className={INPUT_CLASS}
            />
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4">
              <p className="text-sm text-destructive">{error}</p>
              {isEmailUnconfirmed && (
                <div className="mt-2">
                  <p className="text-xs text-muted-foreground">
                    Please check your inbox for a confirmation link.
                  </p>
                  {resendState === "idle" && (
                    <button
                      type="button"
                      onClick={() => void handleResendConfirmation()}
                      className="mt-1 text-xs text-primary underline hover:no-underline"
                    >
                      Resend confirmation email
                    </button>
                  )}
                  {resendState === "sending" && (
                    <span className="mt-1 text-xs text-muted-foreground">Sending…</span>
                  )}
                  {resendState === "sent" && (
                    <span className="mt-1 text-xs text-primary">Confirmation email sent.</span>
                  )}
                </div>
              )}
            </div>
          )}

          <Button type="submit" disabled={loading} className="w-full" size="lg">
            {loading ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <div className="mt-6 space-y-2 text-center text-sm text-muted-foreground">
          <p>
            No account?{" "}
            <Link href="/auth/sign-up" className="text-primary hover:underline">
              Create one
            </Link>
          </p>
          <p>
            <Link href="/" className="hover:text-foreground">
              Continue as guest
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
