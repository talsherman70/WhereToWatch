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
import { getActiveGenres } from "../../../src/modules/catalog/browse";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;
    const rawSlugs = parseProviderSlugs(searchParams.get("providers"));
    const country = parseCountry(searchParams.get("country"));

    const db = getDb();
    const resolved = await resolveProviders(db, rawSlugs);
    if (resolved instanceof NextResponse) return resolved;
    const { providerIds } = resolved;

    const genres = await getActiveGenres(db, providerIds, country);
    return NextResponse.json({ genres });
  } catch (err) {
    console.error("[GET /api/genres]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
