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
import { Logo } from "../../../src/components/brand/Logo";
import { Button } from "../../../src/components/ui/button";
import { createSupabaseBrowserClient } from "../../../src/lib/supabase/client";
import { cn } from "../../../src/lib/utils";

const INPUT_CLASS =
  "h-11 w-full rounded-xl border border-input bg-card px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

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
      <div className="flex min-h-[80vh] items-center justify-center px-4 py-12">
        <div className="w-full max-w-md animate-fade-up text-center space-y-5">
          <span className="text-6xl" aria-hidden="true">📧</span>
          <h1 className="font-display text-4xl">Check your email</h1>
          <p className="text-muted-foreground">
            We sent a confirmation link to <strong className="text-foreground">{email}</strong>.
          </p>
          <p className="text-sm text-muted-foreground">
            Click the link in the email to activate your account. The link expires in 24 hours.
          </p>
          <p className="text-xs text-muted-foreground">
            Can&apos;t find the email? Check your spam or junk folder.
          </p>
          <Link href="/" className="inline-block text-sm text-primary hover:underline">
            Continue as guest →
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[80vh] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md animate-fade-up">
        <Link href="/" aria-label="WhereToWatch home" className="inline-block mb-8">
          <Logo />
        </Link>

        <h1 className="font-display text-5xl tracking-tight">Create account</h1>
        <p className="mt-2 text-muted-foreground">
          Save your subscription preferences and browse history across devices.
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-8 space-y-5">
          {(["displayName", "email", "password", "confirmPassword"] as const).map((field) => {
            const configs = {
              displayName: { label: "Display name", type: "text", autoComplete: "name", hint: undefined, maxLength: 64 },
              email: { label: "Email", type: "email", autoComplete: "email", hint: undefined, maxLength: undefined },
              password: { label: "Password", type: "password", autoComplete: "new-password", hint: "At least 8 characters.", maxLength: undefined },
              confirmPassword: { label: "Confirm password", type: "password", autoComplete: "new-password", hint: undefined, maxLength: undefined },
            };
            const cfg = configs[field];
            const value = field === "displayName" ? displayName : field === "email" ? email : field === "password" ? password : confirmPassword;
            const setValue = field === "displayName" ? setDisplayName : field === "email" ? setEmail : field === "password" ? setPassword : setConfirmPassword;
            const fErr = fieldErrors[field];
            return (
              <div key={field}>
                <label htmlFor={field} className="mb-1.5 block text-sm font-medium text-muted-foreground">
                  {cfg.label}
                </label>
                <input
                  id={field}
                  type={cfg.type}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  required
                  autoComplete={cfg.autoComplete}
                  disabled={loading}
                  {...(cfg.maxLength ? { maxLength: cfg.maxLength } : {})}
                  aria-describedby={fErr ? `${field}-error` : undefined}
                  className={cn(INPUT_CLASS, fErr && "border-destructive")}
                />
                {cfg.hint && !fErr && <p className="mt-1 text-xs text-muted-foreground">{cfg.hint}</p>}
                {fErr && <p id={`${field}-error`} role="alert" className="mt-1 text-xs text-destructive">{fErr}</p>}
              </div>
            );
          })}

          {error && (
            <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4">
              <p className="text-sm text-destructive">{error}</p>
            </div>
          )}

          <Button type="submit" disabled={loading} className="w-full" size="lg">
            {loading ? "Creating account…" : "Create account"}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link href="/auth/sign-in" className="text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
