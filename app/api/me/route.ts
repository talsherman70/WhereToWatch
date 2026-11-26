/**
 * GET  /api/me — returns the authenticated user's profile and subscriptions.
 * DELETE /api/me — permanently deletes the authenticated user's account and all data.
 *
 * Returns 401 when not authenticated.
 *
 * API-006 / API-012 (SPEC §8)
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "../../../src/lib/supabase/server";
import { getDb } from "../../../src/lib/db";
import {
  getOrCreateProfile,
  getUserSubscriptions,
  AccountDeletedException,
  updateDisplayName,
} from "../../../src/modules/profiles/service";
import { deleteUserAccount } from "../../../src/modules/profiles/deletion";

/**
 * Maximum age (seconds) of the most recent authentication event permitted for
 * account deletion. Applied to the AMR (Authentication Methods References)
 * timestamp — not iat — because iat resets on every token refresh, making it
 * unsuitable as a reauthentication signal.
 */
const MAX_AUTH_AGE_FOR_DELETION = 10 * 60; // 10 minutes

/** Supabase AMR entry shape (subset — only fields we need). */
interface AmrEntry {
  method: string;
  timestamp: number;
}

/**
 * Extracts the most recent authentication event timestamp from the JWT AMR
 * (Authentication Methods References) claim.
 *
 * Supabase populates `amr` with the actual authentication events (password
 * entry, OTP, OAuth login, etc.). Crucially, `amr.timestamp` does NOT reset
 * when the access token is auto-refreshed — it reflects when the user genuinely
 * authenticated. This makes it a reliable reauthentication signal, unlike `iat`.
 *
 * Returns the most recent AMR timestamp, or null if the claim is absent (e.g.,
 * legacy tokens issued before Supabase added AMR support).
 */
function extractLatestAmrTimestamp(amr: AmrEntry[] | undefined): number | null {
  if (!amr || amr.length === 0) return null;
  return Math.max(...amr.map((e) => e.timestamp));
}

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
    const profile = await getOrCreateProfile(db, user.id);
    const subscriptions = await getUserSubscriptions(db, user.id);

    return NextResponse.json({
      userId: user.id,
      email: user.email,
      displayName: profile.displayName ?? null,
      countryCode: profile.countryCode,
      subscriptions: subscriptions.map((p) => ({
        id: p.id,
        slug: p.slug,
        displayName: p.displayName,
      })),
    });
  } catch (err) {
    if (err instanceof AccountDeletedException) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[GET /api/me]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// Body schema: require explicit confirmation to prevent accidental deletion.
const deleteBodySchema = z.object({
  confirm: z.literal("delete my account"),
});

const patchBodySchema = z.object({
  displayName: z.string().min(1).max(64),
});

export async function PATCH(req: NextRequest) {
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

    const parsed = patchBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid body", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const db = getDb();
    // Tombstone check: prevent updates on deleted accounts.
    // getOrCreateProfile throws AccountDeletedException when deletedAt is set.
    await getOrCreateProfile(db, user.id);
    await updateDisplayName(db, user.id, parsed.data.displayName);

    return NextResponse.json({ updated: true });
  } catch (err) {
    if (err instanceof AccountDeletedException) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (err instanceof Error && err.message.includes("Display name")) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("[PATCH /api/me]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/me
 *
 * Permanently deletes the authenticated user's account and all associated data.
 * Requires { "confirm": "delete my account" } in the request body.
 *
 * Response:
 *   200 { deleted: true }                           — full deletion succeeded
 *   200 { deleted: true, authDeletionPending: true } — data deleted, Auth retry pending
 *   400 { error }                                   — missing/invalid confirmation
 *   401 { error }                                   — not authenticated
 *
 * API-012 (SPEC §8), NFR-002
 */
export async function DELETE(req: NextRequest) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Require a recent authentication event before allowing account deletion.
    //
    // We decode the AMR (Authentication Methods References) claim from the JWT.
    // Supabase populates amr[].timestamp with the time the user ACTUALLY
    // authenticated (password entry, OAuth login, OTP, etc.). Unlike iat, this
    // timestamp does NOT reset when the access token is auto-refreshed — so a
    // user whose token was silently refreshed 2 minutes ago but who authenticated
    // 3 hours ago will still be blocked.
    //
    // If AMR is absent (no authentication event record in the token), we reject
    // rather than falling back to iat. iat is not a reliable authentication signal
    // because it resets on every token refresh.
    //
    // getUser() already validated the JWT cryptographically; getSession() just
    // gives us the token bytes for claim extraction.
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let authTimestamp: number | null;
    try {
      const parts = session.access_token.split(".");
      if (parts.length < 2 || !parts[1]) throw new Error("malformed token");
      const payload = JSON.parse(
        Buffer.from(parts[1], "base64url").toString(),
      ) as { amr?: AmrEntry[] };

      authTimestamp = extractLatestAmrTimestamp(payload.amr);
    } catch {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // No AMR = no verifiable authentication event — require re-login.
    if (authTimestamp === null) {
      return NextResponse.json(
        {
          error:
            "Re-authentication required. Please sign in again before deleting your account.",
        },
        { status: 403 },
      );
    }

    const authAgeSeconds = Math.floor(Date.now() / 1000) - authTimestamp;
    if (authAgeSeconds > MAX_AUTH_AGE_FOR_DELETION) {
      return NextResponse.json(
        {
          error:
            "Re-authentication required. Please sign in again before deleting your account.",
        },
        { status: 403 },
      );
    }

    // Require explicit confirmation in body — prevents accidental deletion
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Request body is required: { \"confirm\": \"delete my account\" }" },
        { status: 400 },
      );
    }

    const parsed = deleteBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Confirmation required",
          details: "Body must be: { \"confirm\": \"delete my account\" }",
        },
        { status: 400 },
      );
    }

    const db = getDb();
    const result = await deleteUserAccount(db, user.id);

    if (result.authDeletionFailed) {
      // Data is deleted, sessions revoked, but Auth record removal is pending retry.
      // Return 200 to the user — from their perspective the account is gone.
      return NextResponse.json(
        { deleted: true, authDeletionPending: true },
        { status: 200 },
      );
    }

    return NextResponse.json({ deleted: true }, { status: 200 });
  } catch (err) {
    console.error("[DELETE /api/me]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
