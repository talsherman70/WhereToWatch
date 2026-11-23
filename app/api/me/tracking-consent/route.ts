/**
 * GET  /api/me/tracking-consent  — returns current tracking consent status
 * PUT  /api/me/tracking-consent  — updates consent preference
 *
 * Tracking consent gates optional interaction event collection (POST /api/events).
 * Default: false — no events are collected until the user explicitly opts in.
 *
 * Body (PUT): { consent: boolean }
 * Response:   { trackingConsent: boolean }
 *
 * M5 privacy controls — not in original SPEC §8 API table but required by M5 approval.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "../../../../src/lib/db";
import { profiles } from "../../../../src/lib/db/schema";
import { getActiveUserId } from "../../../../src/lib/api-helpers";

const bodySchema = z.object({
  consent: z.boolean(),
});

export async function GET() {
  try {
    const db = getDb();
    const userId = await getActiveUserId(db);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [row] = await db
      .select({ trackingConsent: profiles.trackingConsent })
      .from(profiles)
      .where(eq(profiles.userId, userId));

    // Profile may not exist yet for a brand-new user; default to false
    return NextResponse.json({ trackingConsent: row?.trackingConsent ?? false });
  } catch (err) {
    console.error("[GET /api/me/tracking-consent]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const db = getDb();
    const userId = await getActiveUserId(db);
    if (!userId) {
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

    const { consent } = parsed.data;
    const now = new Date();

    await db
      .update(profiles)
      .set({
        trackingConsent: consent,
        trackingConsentUpdatedAt: now,
        updatedAt: now,
      })
      .where(eq(profiles.userId, userId));

    return NextResponse.json({ trackingConsent: consent });
  } catch (err) {
    console.error("[PUT /api/me/tracking-consent]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
