/**
 * GET /api/titles
 *
 * Browse subscription-eligible titles with pagination and optional filters.
 *
 * Query params:
 *   providers   — required; comma-separated provider slugs (e.g. netflix,hbo)
 *   country     — 2-letter country code; default IL
 *   type        — MOVIE | SERIES (optional)
 *   genre       — genre slug (optional)
 *   cursor      — opaque pagination cursor
 *   limit       — 1–50; default 20
 *
 * Returns 400 when no valid providers are supplied.
 * API-002 (SPEC §8)
 */

import { NextRequest, NextResponse } from "next/server";
import { getDb } from "../../../src/lib/db";
import {
  getAuthUserId,
  parseCountry,
  parseLimit,
  parseProviderSlugs,
  resolveProviders,
  staleWarning,
} from "../../../src/lib/api-helpers";
import { browseEligibleTitles } from "../../../src/modules/catalog/browse";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;
    const rawSlugs = parseProviderSlugs(searchParams.get("providers"));
    const country = parseCountry(searchParams.get("country"));
    const type = searchParams.get("type") as "MOVIE" | "SERIES" | null;
    const genreSlug = searchParams.get("genre") ?? undefined;
    const cursor = searchParams.get("cursor") ?? undefined;
    const limit = parseLimit(searchParams.get("limit"));

    if (type && type !== "MOVIE" && type !== "SERIES") {
      return NextResponse.json({ error: "type must be MOVIE or SERIES" }, { status: 400 });
    }

    const db = getDb();
    const [resolved, userId] = await Promise.all([
      resolveProviders(db, rawSlugs),
      getAuthUserId(),
    ]);
    if (resolved instanceof NextResponse) return resolved;
    const { providerIds } = resolved;

    const result = await browseEligibleTitles(db, {
      providerIds,
      countryCode: country,
      type: type ?? undefined,
      genreSlug,
      cursor,
      limit,
      hiddenByUser: userId ?? undefined,
    });

    // Annotate stale observations with warnings
    const items = result.items.map((item) => ({
      ...item,
      availability: item.availability.map((a) => ({
        ...a,
        checkedAt: a.checkedAt.toISOString(),
        warning: a.status === "STALE" ? staleWarning(a.checkedAt) : undefined,
      })),
    }));

    // Guest browse results are not personalized — safe to cache publicly.
    // Auth'd results filter hidden titles per user — must not be shared.
    const cacheHeader = userId
      ? "private, no-cache"
      : "public, s-maxage=60, stale-while-revalidate=120";

    return NextResponse.json(
      { items, nextCursor: result.nextCursor, hasMore: result.hasMore },
      { headers: { "Cache-Control": cacheHeader } },
    );
  } catch (err) {
    console.error("[GET /api/titles]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
