/**
 * Account settings page.
 *
 * Shows the authenticated user's profile details and allows editing
 * the display name. Redirects to sign-in if not authenticated.
 *
 * Sign-out is handled by the UserNav component in the header.
 */

import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "../../src/lib/db";
import { getAuthUserId } from "../../src/lib/api-helpers";
import { getOrCreateProfile, getUserSubscriptions } from "../../src/modules/profiles/service";
import { createSupabaseServerClient } from "../../src/lib/supabase/server";
import { DisplayNameForm } from "../../src/components/account/DisplayNameForm";
import { ProviderGlyph } from "../../src/components/titles/ProviderBadge";

export default async function AccountPage() {
  const userId = await getAuthUserId();
  if (!userId) {
    redirect("/auth/sign-in");
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();

  const db = getDb();
  const [profile, subscriptions] = await Promise.all([
    getOrCreateProfile(db, userId),
    getUserSubscriptions(db, userId),
  ]);

  return (
    <div className="mx-auto max-w-lg px-4 py-10 md:px-8">
      <h1 className="font-display text-5xl tracking-tight">Account</h1>
      <p className="mt-2 text-muted-foreground">Manage your profile and streaming subscriptions.</p>

      <div className="mt-8 space-y-4">
        {/* Profile */}
        <section className="rounded-2xl border border-border bg-card p-6">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Profile</h2>
          <div className="mt-4 space-y-4">
            <div>
              <p className="text-xs text-muted-foreground">Email</p>
              <p className="mt-0.5 text-sm">{user?.email ?? "—"}</p>
            </div>
            <DisplayNameForm currentName={profile.displayName ?? ""} />
          </div>
        </section>

        {/* Subscriptions */}
        <section className="rounded-2xl border border-border bg-card p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Subscriptions
            </h2>
            <Link href="/onboarding" className="text-xs text-primary hover:underline">
              Edit
            </Link>
          </div>
          {subscriptions.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No subscriptions saved.</p>
          ) : (
            <ul className="mt-4 flex flex-wrap gap-3">
              {subscriptions.map((s) => (
                <li key={s.id} className="flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-sm">
                  <ProviderGlyph slug={s.slug} size="sm" />
                  {s.displayName}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
