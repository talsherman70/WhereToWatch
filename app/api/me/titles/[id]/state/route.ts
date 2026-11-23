/**
 * GET  /api/me/titles/[id]/state  — returns current watchlist/watched/hidden state
 * PUT  /api/me/titles/[id]/state  — partial-update (PATCH semantics) title state
 *
 * Body (PUT): { watchlisted?: boolean; watched?: boolean; hidden?: boolean }
 * At least one field must be provided.
 *
 * Response: { userId, titleId, watchlisted, watched, hidden, updatedAt }
 *
 * API-009 — FR-035
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "../../../../../../src/lib/db";
import { getActiveUserId } from "../../../../../../src/lib/api-helpers";
import {
  getTitleState,
  setTitleState,
} from "../../../../../../src/modules/interactions/service";
import { recordEvent } from "../../../../../../src/modules/interactions/events";

const bodySchema = z
  .object({
    watchlisted: z.boolean().optional(),
    watched: z.boolean().optional(),
    hidden: z.boolean().optional(),
  })
  .refine((v) => v.watchlisted !== undefined || v.watched !== undefined || v.hidden !== undefined, {
    message: "At least one of watchlisted, watched, or hidden must be provided",
  });

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteContext) {
  try {
    const db = getDb();
    const userId = await getActiveUserId(db);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: titleId } = await params;
    const row = await getTitleState(db, userId, titleId);

    if (!row) {
      // No row means the user has not interacted — return neutral defaults
      return NextResponse.json({
        userId,
        titleId,
        watchlisted: false,
        watched: false,
        hidden: false,
        updatedAt: null,
      });
    }

    return NextResponse.json({
      ...row,
      updatedAt: row.updatedAt.toISOString(),
    });
  } catch (err) {
    console.error("[GET /api/me/titles/[id]/state]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: RouteContext) {
  try {
    const db = getDb();
    const userId = await getActiveUserId(db);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: titleId } = await params;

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

    await setTitleState(db, userId, titleId, parsed.data);
    const row = await getTitleState(db, userId, titleId);

    // Fire-and-forget event recording (consent enforced inside recordEvent).
    // State writes succeed regardless of consent status.
    const { watchlisted, watched, hidden } = parsed.data;
    if (watchlisted === true)
      void recordEvent(db, userId, "title_watchlist_add", { titleId });
    if (watchlisted === false)
      void recordEvent(db, userId, "title_watchlist_remove", { titleId });
    if (watched === true) void recordEvent(db, userId, "title_watched", { titleId });
    if (watched === false) void recordEvent(db, userId, "title_unwatched", { titleId });
    if (hidden === true) void recordEvent(db, userId, "title_hidden", { titleId });
    if (hidden === false) void recordEvent(db, userId, "title_unhidden", { titleId });

    return NextResponse.json({
      ...row,
      updatedAt: row?.updatedAt.toISOString(),
    });
  } catch (err) {
    console.error("[PUT /api/me/titles/[id]/state]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
