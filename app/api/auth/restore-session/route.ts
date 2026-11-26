/**
 * GET /api/auth/restore-session
 *
 * Returns the authenticated user's saved provider slugs from the DB.
 * Called client-side after a successful sign-in to hydrate the sd_providers
 * cookie and localStorage with the user's saved subscriptions.
 *
 * Response:
 *   200 { slugs: string[] }  — authenticated; slugs may be empty for new users
 *   401 { error }            — not authenticated
 */

import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "../../../../src/lib/supabase/server";
import { getDb } from "../../../../src/lib/db";
import { getUserSubscriptions } from "../../../../src/modules/profiles/service";

export async function GET() {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const db = getDb();
    const subscriptions = await getUserSubscriptions(db, user.id);
    const slugs = subscriptions.map((s) => s.slug);

    return NextResponse.json({ slugs });
  } catch (err) {
    console.error("[GET /api/auth/restore-session]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
