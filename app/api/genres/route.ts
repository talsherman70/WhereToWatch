/**
 * GET /api/genres
 *
 * Returns genres that have at least one eligible title for the given providers.
 *
 * Query params:
 *   providers — required; comma-separated provider slugs
 *   country   — 2-letter country code; default IL
 */

import { NextRequest, NextResponse } from "next/server";
import { getDb } from "../../../src/lib/db";
import {
  parseCountry,
  parseProviderSlugs,
  resolveProviders,
} from "../../../src/lib/api-helpers";
import { getActiveGenresCached } from "../../../src/modules/catalog/browse";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;
    const rawSlugs = parseProviderSlugs(searchParams.get("providers"));
    const country = parseCountry(searchParams.get("country"));

    const db = getDb();
    const resolved = await resolveProviders(db, rawSlugs);
    if (resolved instanceof NextResponse) return resolved;
    const { providerIds } = resolved;

    // Uses Next.js data cache (5 min TTL) — avoids expensive DISTINCT+EXISTS query on repeat calls
    const genres = await getActiveGenresCached([...providerIds].sort(), country);
    return NextResponse.json({ genres }, {
      headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" },
    });
  } catch (err) {
    console.error("[GET /api/genres]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
