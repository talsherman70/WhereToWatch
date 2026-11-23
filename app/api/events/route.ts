/**
 * POST /api/events
 *
 * Records an interaction event for the authenticated user.
 *
 * Security model:
 * - Requires a valid session (401 if unauthenticated). Guest events are blocked
 *   until an explicit guest-consent mechanism is implemented.
 * - userId comes exclusively from the server session; it is never accepted from
 *   the request body (prevents forged user IDs).
 * - Per-user rate limit: 60 events/minute. Returns 429 when exceeded.
 * - Tracking consent is enforced server-side: if profiles.tracking_consent is
 *   false the event is silently accepted (202) but not persisted. This keeps
 *   the client simple — it does not need to know the consent state before calling.
 *
 * Body: { eventType: string; titleId?: string; payload?: object }
 * Response:
 *   201 { recorded: true }  — event persisted
 *   202 { recorded: false, reason: "consent_not_given" }  — silently dropped
 *   400 { error, details }  — validation failure
 *   401 { error }           — unauthenticated
 *   429 { error }           — rate limit exceeded
 */

import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "../../../src/lib/db";
import { profiles } from "../../../src/lib/db/schema";
import { getActiveUserId } from "../../../src/lib/api-helpers";
import { checkEventRateLimit } from "../../../src/lib/event-rate-limiter";
import {
  incomingEventSchema,
  recordEvent,
  type EventType,
} from "../../../src/modules/interactions/events";

export async function POST(req: NextRequest) {
  // ── Authentication + tombstone guard ─────────────────────────────────────────
  // getActiveUserId checks both the Supabase session AND profiles.deleted_at,
  // so tombstoned accounts are blocked even while a valid JWT is still live.
  const db = getDb();
  const userId = await getActiveUserId(db);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // ── Rate limit ──────────────────────────────────────────────────────────────
  const rateLimit = await checkEventRateLimit(db, userId);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many events. Please slow down." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.resetInSeconds),
          "X-RateLimit-Remaining": "0",
        },
      },
    );
  }

  // ── Parse and validate body ─────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = incomingEventSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid event", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { eventType, titleId, payload } = parsed.data;

  // ── Consent check ───────────────────────────────────────────────────────────
  // Consent is also enforced inside recordEvent, but we check here too so we
  // can return a meaningful 202 (not an error) instead of a silent 201.
  const consentRows = await db
    .select({ trackingConsent: profiles.trackingConsent })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  const consented = consentRows[0]?.trackingConsent ?? false;
  if (!consented) {
    return NextResponse.json(
      { recorded: false, reason: "consent_not_given" },
      { status: 202 },
    );
  }

  // ── Record ──────────────────────────────────────────────────────────────────
  await recordEvent(db, userId, eventType as EventType, {
    titleId,
    payload: payload as Record<string, unknown> | undefined,
  });

  return NextResponse.json({ recorded: true }, { status: 201 });
}
