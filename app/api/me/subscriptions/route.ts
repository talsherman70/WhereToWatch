/**
 * PUT /api/me/subscriptions
 *
 * Atomically replaces the authenticated user's subscription list.
 * Body: { providerSlugs: string[] }   (slugs are resolved to IDs server-side)
 *
 * Returns 400 when no valid slugs are provided.
 * Returns 401 when not authenticated.
 *
 * API-007 (SPEC §8)
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "../../../../src/lib/supabase/server";
import { getDb } from "../../../../src/lib/db";
import {
  getOrCreateProfile,
  getUserSubscriptions,
  resolveProviderSlugsToIds,
  setUserSubscriptions,
} from "../../../../src/modules/profiles/service";

const bodySchema = z.object({
  providerSlugs: z.array(z.string().min(1)).min(0),
});

export async function PUT(req: NextRequest) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid body", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { providerSlugs } = parsed.data;
    const db = getDb();

    // Ensure profile exists
    await getOrCreateProfile(db, user.id);

    // Resolve slugs → IDs
    const resolved = await resolveProviderSlugsToIds(db, providerSlugs);
    const providerIds = resolved.map((r) => r.id);

    if (providerSlugs.length > 0 && providerIds.length === 0) {
      return NextResponse.json(
        { error: "No valid provider slugs supplied", received: providerSlugs },
        { status: 400 },
      );
    }

    await setUserSubscriptions(db, user.id, providerIds);

    const updated = await getUserSubscriptions(db, user.id);
    return NextResponse.json({
      subscriptions: updated.map((p) => ({
        id: p.id,
        slug: p.slug,
        displayName: p.displayName,
      })),
    });
  } catch (err) {
    console.error("[PUT /api/me/subscriptions]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
