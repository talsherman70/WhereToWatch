/**
 * Supabase Auth callback handler.
 * Exchanges the auth code for a session and redirects to the app.
 */

import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "../../../src/lib/supabase/server";

export async function GET(req: NextRequest) {
  const { searchParams, origin } = req.nextUrl;
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/";

  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return NextResponse.redirect(`${origin}/auth/sign-in?error=callback_failed`);
}
