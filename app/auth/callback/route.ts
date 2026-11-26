/**
 * Supabase Auth callback handler.
 * Exchanges the auth code for a session, hydrates the sd_providers cookie
 * from the user's saved subscriptions, and redirects to the app.
 *
 * Returning users (with saved subscriptions) land on the homepage.
 * New users (no saved subscriptions) are directed to onboarding.
 */

import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "../../../src/lib/supabase/server";
import { getDb } from "../../../src/lib/db";
import { getUserSubscriptions } from "../../../src/modules/profiles/service";
import {
  GUEST_PROVIDERS_COOKIE,
  GUEST_PROVIDERS_MAX_AGE,
  serializeGuestProviderCookie,
} from "../../../src/lib/guest-context";

export async function GET(req: NextRequest) {
  const { searchParams, origin } = req.nextUrl;
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/";

  if (code) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.user) {
      // Hydrate sd_providers cookie from saved subscriptions so the user lands
      // on the browse page rather than onboarding (returning users).
      let slugs: string[] = [];
      try {
        const db = getDb();
        const subs = await getUserSubscriptions(db, data.user.id);
        slugs = subs.map((s) => s.slug);
      } catch {
        // Non-fatal: user will just see onboarding and can re-select providers.
      }

      const destination = slugs.length > 0 ? `${origin}${next}` : `${origin}/onboarding`;
      const response = NextResponse.redirect(destination);

      if (slugs.length > 0) {
        response.cookies.set({
          name: GUEST_PROVIDERS_COOKIE,
          value: serializeGuestProviderCookie(slugs),
          path: "/",
          maxAge: GUEST_PROVIDERS_MAX_AGE,
          sameSite: "lax",
        });
      }

      return response;
    }
  }

  return NextResponse.redirect(`${origin}/auth/sign-in?error=callback_failed`);
}
