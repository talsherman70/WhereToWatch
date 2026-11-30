/**
 * GET /api/providers
 *
 * Returns all active streaming providers with metadata.
 * Includes a coverageNote for Apple TV+ explaining incomplete movie coverage.
 *
 * API-001 (SPEC §8)
 */

import { NextResponse } from "next/server";
import { getDb } from "../../../src/lib/db";
import { getActiveProviders } from "../../../src/modules/profiles/service";

// Static coverage notes per provider
const COVERAGE_NOTES: Record<string, string> = {
  apple:
    "Apple TV+ movie coverage is incomplete. The Movie of the Night catalog for Apple includes the full iTunes Store; we enumerate series only to avoid wasting quota on rent/buy titles. Apple TV+ series coverage is comprehensive.",
};

export async function GET() {
  try {
    const db = getDb();
    const rows = await getActiveProviders(db);

    const providers = rows.map((p) => ({
      id: p.id,
      slug: p.slug,
      displayName: p.displayName,
      coverageNote: COVERAGE_NOTES[p.slug] ?? null,
    }));

    return NextResponse.json({ providers }, {
      headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=86400" },
    });
  } catch (err) {
    console.error("[GET /api/providers]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
