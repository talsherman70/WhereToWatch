"use client";

/**
 * Sign-up page — Supabase Auth email/password registration.
 *
 * Collects display name (stored in raw_user_meta_data, written to profiles
 * by the handle_new_user trigger in migration 0007) and password confirmation.
 *
 * After sign-up, Supabase sends a confirmation email. The email link goes to
 * /auth/callback which hydrates the sd_providers cookie and redirects to either
 * the homepage (returning user) or onboarding (new user).
 *
 * FR-003: profile created on first auth event (trigger).
 */

import { useState } from "react";
import Link from "next/link";
import { createSupabaseBrowserClient } from "../../../src/lib/supabase/client";

export default function SignUpPage() {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  function validate(): boolean {
    const errors: Record<string, string> = {};
    const name = displayName.trim();
    if (!name) errors.displayName = "Display name is required.";
    else if (name.length > 64) errors.displayName = "Display name must be 64 characters or fewer.";
    if (!email) errors.email = "Email is required.";
    if (password.length < 8) errors.password = "Password must be at least 8 characters.";
    if (password !== confirmPassword) errors.confirmPassword = "Passwords do not match.";
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!validate()) return;

    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: authError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          data: { display_name: displayName.trim() },
        },
      });
      if (authError) {
        const msg = authError.message.toLowerCase();
        if (msg.includes("already registered") || msg.includes("user already exists")) {
          setError("An account with this email already exists. Try signing in instead.");
        } else {
          setError(authError.message);
        }
      } else {
        setSuccess(true);
      }
    } finally {
      setLoading(false);
    }
  }

  if (success) {
    return (
      <div className="mx-auto mt-20 max-w-sm text-center space-y-4">
        <div className="text-5xl" aria-hidden="true">📧</div>
        <h1 className="text-xl font-bold text-gray-100">Check your email</h1>
        <p className="text-sm text-gray-400">
          We sent a confirmation link to <strong>{email}</strong>.
        </p>
        <p className="text-sm text-gray-400">
          Click the link in the email to activate your account. The link expires in 24 hours.
        </p>
        <p className="text-xs text-gray-500">
          Can&apos;t find the email? Check your spam or junk folder.
        </p>
        <Link href="/" className="inline-block text-sm text-blue-400 hover:text-blue-300">
          Continue as guest →
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto mt-20 max-w-sm space-y-6">
      <h1 className="text-2xl font-bold text-gray-100">Create account</h1>
      <p className="text-sm text-gray-500">
        Save your subscription preferences and browse history across devices.
      </p>

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
        <div>
          <label htmlFor="displayName" className="mb-1 block text-sm text-gray-400">
            Display name
          </label>
          <input
            id="displayName"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
            maxLength={64}
            autoComplete="name"
            disabled={loading}
            aria-describedby={fieldErrors.displayName ? "displayName-error" : undefined}
            className="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
          />
          {fieldErrors.displayName && (
            <p id="displayName-error" className="mt-1 text-xs text-red-400">
              {fieldErrors.displayName}
            </p>
          )}
        </div>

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
            aria-describedby={fieldErrors.email ? "email-error" : undefined}
            className="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
          />
          {fieldErrors.email && (
            <p id="email-error" className="mt-1 text-xs text-red-400">
              {fieldErrors.email}
            </p>
          )}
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
            minLength={8}
            autoComplete="new-password"
            disabled={loading}
            aria-describedby={fieldErrors.password ? "password-error" : undefined}
            className="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
          />
          <p className="mt-1 text-xs text-gray-600">At least 8 characters.</p>
          {fieldErrors.password && (
            <p id="password-error" className="mt-1 text-xs text-red-400">
              {fieldErrors.password}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="confirmPassword" className="mb-1 block text-sm text-gray-400">
            Confirm password
          </label>
          <input
            id="confirmPassword"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            autoComplete="new-password"
            disabled={loading}
            aria-describedby={fieldErrors.confirmPassword ? "confirmPassword-error" : undefined}
            className="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
          />
          {fieldErrors.confirmPassword && (
            <p id="confirmPassword-error" className="mt-1 text-xs text-red-400">
              {fieldErrors.confirmPassword}
            </p>
          )}
        </div>

        {error && (
          <p className="text-sm text-red-400" role="alert">
            {error}
          </p>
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
          {loading ? "Creating account…" : "Create account"}
        </button>
      </form>

      <p className="text-center text-sm text-gray-500">
        Already have an account?{" "}
        <Link href="/auth/sign-in" className="text-blue-400 hover:text-blue-300">
          Sign in
        </Link>
      </p>
    </div>
  );
}
