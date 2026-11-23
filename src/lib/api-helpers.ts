/**
 * Shared helpers for API route handlers.
 */

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import type { Db } from "./db";
import { profiles } from "./db/schema";
import { resolveProviderSlugsToIds } from "../modules/profiles/service";
import { createSupabaseServerClient } from "./supabase/server";

export const DEFAULT_COUNTRY = "IL";
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;

/** Parse and validate provider slugs from a query parameter (comma-separated). */
export function parseProviderSlugs(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

/** Parse and clamp limit from a query parameter. */
export function parseLimit(raw: string | null): number {
  const n = raw ? parseInt(raw, 10) : DEFAULT_LIMIT;
  if (isNaN(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

/** Validate and normalize country code (default IL). */
export function parseCountry(raw: string | null): string {
  if (!raw) return DEFAULT_COUNTRY;
  const c = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : DEFAULT_COUNTRY;
}

/**
 * Resolve provider slugs to UUIDs. Returns 400 if none of the slugs are valid.
 * Returns null + response when validation fails (caller should return the response).
 */
export async function resolveProviders(
  db: Db,
  rawSlugs: string[],
): Promise<{ providerIds: string[]; slugToId: Map<string, string> } | NextResponse> {
  if (rawSlugs.length === 0) {
    return NextResponse.json(
      { error: "At least one provider slug is required (providers=netflix,hbo)" },
      { status: 400 },
    );
  }

  const resolved = await resolveProviderSlugsToIds(db, rawSlugs);
  if (resolved.length === 0) {
    return NextResponse.json(
      { error: "No valid provider slugs supplied", received: rawSlugs },
      { status: 400 },
    );
  }

  const slugToId = new Map(resolved.map((r) => [r.slug, r.id]));
  const providerIds = resolved.map((r) => r.id);
  return { providerIds, slugToId };
}

/** Stale warning message given a checkedAt date. */
export function staleWarning(checkedAt: Date): string {
  const daysAgo = Math.floor((Date.now() - checkedAt.getTime()) / 86_400_000);
  return `Availability last verified ${daysAgo} day${daysAgo !== 1 ? "s" : ""} ago and may have changed.`;
}

/**
 * Returns the authenticated user's ID from the Supabase session cookie, or null if unauthenticated.
 *
 * Usage in API route handlers:
 *   const userId = await getAuthUserId();
 *   if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
 *
 * Prefer getActiveUserId(db) for /api/me/* routes — it additionally blocks tombstoned accounts.
 */
export async function getAuthUserId(): Promise<string | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Returns the authenticated user's ID only if the account is active (not tombstoned).
 *
 * This is the preferred function for all /api/me/* routes. Unlike getAuthUserId(), it
 * additionally checks profiles.deleted_at, blocking tombstoned accounts from operating
 * on user data while a valid JWT is still live (JWTs are short-lived but cannot be
 * explicitly revoked after account deletion completes).
 *
 * Returns null if:
 *   - User is not authenticated
 *   - Profile has deleted_at set (account deletion in progress)
 *   - Any error occurs
 *
 * Callers should return 401 when this returns null.
 */
export async function getActiveUserId(db: Db): Promise<string | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    const rows = await db
      .select({ deletedAt: profiles.deletedAt })
      .from(profiles)
      .where(eq(profiles.userId, user.id))
      .limit(1);

    // No profile row = brand-new user, not yet tombstoned
    const profile = rows[0];
    if (!profile) return user.id;

    // If deleted_at is set, the account is tombstoned — block all access
    if (profile.deletedAt !== null) return null;

    return user.id;
  } catch {
    return null;
  }
}
