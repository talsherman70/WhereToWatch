/**
 * Supabase Admin client factory.
 *
 * Uses the service role key to call Supabase Auth Admin APIs (e.g. deleteUser,
 * signOut by userId). This client bypasses RLS and must only be used server-side
 * for privileged operations — never exposed to client code.
 *
 * Security:
 * - SUPABASE_SERVICE_ROLE_KEY is a server-side-only secret (never NEXT_PUBLIC_).
 * - Never pass this client or its key to client components or API responses.
 * - Only used for account deletion workflow (DELETE /api/me).
 */

import { createClient } from "@supabase/supabase-js";

export function createSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set for admin operations",
    );
  }

  return createClient(url, serviceKey, {
    auth: {
      // Disable automatic token refresh and session persistence — this is a
      // short-lived server-side client for a single privileged operation.
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
