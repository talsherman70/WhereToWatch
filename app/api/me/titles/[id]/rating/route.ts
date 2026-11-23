/**
 * GET    /api/me/titles/[id]/rating  — returns current rating (null if unrated)
 * PUT    /api/me/titles/[id]/rating  — upsert rating (1–5 stars, optional review)
 * DELETE /api/me/titles/[id]/rating  — remove rating
 *
 * Body (PUT): { stars: 1|2|3|4|5; reviewText?: string | null }
 *
 * Response (GET/PUT): { userId, titleId, stars, reviewText, updatedAt }
 * Response (DELETE):  204 No Content
 *
 * API-010 — FR-034
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "../../../../../../src/lib/db";
import { getActiveUserId } from "../../../../../../src/lib/api-helpers";
import {
  getRating,
  setRating,
  deleteRating,
} from "../../../../../../src/modules/interactions/service";
import { recordEvent } from "../../../../../../src/modules/interactions/events";

const bodySchema = z.object({
  stars: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
  reviewText: z.string().max(2000).nullable().optional(),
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
    const row = await getRating(db, userId, titleId);

    if (!row) {
      return NextResponse.json({ rating: null });
    }

    return NextResponse.json({
      userId: row.userId,
      titleId: row.titleId,
      stars: row.stars,
      reviewText: row.reviewText,
      updatedAt: row.updatedAt.toISOString(),
    });
  } catch (err) {
    console.error("[GET /api/me/titles/[id]/rating]", err);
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

    const { stars, reviewText } = parsed.data;
    await setRating(db, userId, titleId, stars, reviewText ?? null);
    const row = await getRating(db, userId, titleId);

    // Fire-and-forget event (consent enforced inside recordEvent)
    void recordEvent(db, userId, "title_rated", { titleId, payload: { stars } });

    return NextResponse.json({
      userId: row!.userId,
      titleId: row!.titleId,
      stars: row!.stars,
      reviewText: row!.reviewText,
      updatedAt: row!.updatedAt.toISOString(),
    });
  } catch (err) {
    console.error("[PUT /api/me/titles/[id]/rating]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  try {
    const db = getDb();
    const userId = await getActiveUserId(db);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: titleId } = await params;
    await deleteRating(db, userId, titleId);

    // Fire-and-forget event (consent enforced inside recordEvent)
    void recordEvent(db, userId, "title_rating_deleted", { titleId });

    return new NextResponse(null, { status: 204 });
  } catch (err) {
    console.error("[DELETE /api/me/titles/[id]/rating]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
