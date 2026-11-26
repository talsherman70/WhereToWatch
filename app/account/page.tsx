/**
 * Account settings page.
 *
 * Shows the authenticated user's profile details and allows editing
 * the display name. Redirects to sign-in if not authenticated.
 *
 * Sign-out is handled by the UserNav component in the header.
 */

import { redirect } from "next/navigation";
import { getDb } from "../../src/lib/db";
import { getAuthUserId } from "../../src/lib/api-helpers";
import { getOrCreateProfile, getUserSubscriptions } from "../../src/modules/profiles/service";
import { createSupabaseServerClient } from "../../src/lib/supabase/server";
import { DisplayNameForm } from "../../src/components/account/DisplayNameForm";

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
    <div className="mx-auto max-w-lg space-y-8 py-8">
      <h1 className="text-2xl font-bold text-gray-100">Account settings</h1>

      <section className="space-y-4 rounded-xl border border-gray-800 bg-gray-900 p-6">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500">Profile</h2>

        <div>
          <p className="text-xs text-gray-500">Email</p>
          <p className="mt-0.5 text-sm text-gray-200">{user?.email ?? "—"}</p>
        </div>

        <DisplayNameForm currentName={profile.displayName ?? ""} />
      </section>

      <section className="space-y-4 rounded-xl border border-gray-800 bg-gray-900 p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
            Subscriptions
          </h2>
          <a
            href="/onboarding"
            className="text-xs text-blue-400 hover:text-blue-300"
          >
            Edit
          </a>
        </div>
        {subscriptions.length === 0 ? (
          <p className="text-sm text-gray-500">No subscriptions saved.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {subscriptions.map((s) => (
              <li
                key={s.id}
                className="rounded-full bg-gray-800 px-3 py-1 text-xs text-gray-300"
              >
                {s.displayName}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
