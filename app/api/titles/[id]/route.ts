/**
 * GET /api/titles/:id
 *
 * Returns full title detail including synopsis, season availability,
 * per-provider deep links, and freshness information.
 *
 * Query params:
 *   providers   — required; comma-separated provider slugs
 *   country     — 2-letter country code; default IL
 *
 * Returns 404 when the title does not exist or is not eligible for
 * the given providers/country combination.
 *
 * API-003 (SPEC §8)
 */

import { NextRequest, NextResponse } from "next/server";
import { getDb } from "../../../../src/lib/db";
import {
  parseCountry,
  parseProviderSlugs,
  resolveProviders,
  staleWarning,
} from "../../../../src/lib/api-helpers";
import { getTitleDetail } from "../../../../src/modules/catalog/browse";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;

    // Basic UUID format check
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json({ error: "Invalid title ID" }, { status: 400 });
    }

    const { searchParams } = req.nextUrl;
    const rawSlugs = parseProviderSlugs(searchParams.get("providers"));
    const country = parseCountry(searchParams.get("country"));

    const db = getDb();
    const resolved = await resolveProviders(db, rawSlugs);
    if (resolved instanceof NextResponse) return resolved;
    const { providerIds } = resolved;

    const detail = await getTitleDetail(db, id, providerIds, country);
    if (!detail) {
      return NextResponse.json({ error: "Title not found or not eligible" }, { status: 404 });
    }

    // Serialize dates and annotate stale warnings
    const response = {
      ...detail,
      availability: detail.availability.map((a) => ({
        ...a,
        checkedAt: a.checkedAt.toISOString(),
        warning: a.status === "STALE" ? staleWarning(a.checkedAt) : undefined,
      })),
      titleAvailability: detail.titleAvailability.map((a) => ({
        ...a,
        checkedAt: a.checkedAt.toISOString(),
        validUntil: a.validUntil?.toISOString() ?? null,
        warning: a.status === "STALE" ? staleWarning(a.checkedAt) : undefined,
      })),
      seasonDetail: detail.seasonDetail.map((s) => ({
        ...s,
        availability: s.availability.map((a) => ({
          ...a,
          checkedAt: a.checkedAt.toISOString(),
          validUntil: a.validUntil?.toISOString() ?? null,
          warning: a.status === "STALE" ? staleWarning(a.checkedAt) : undefined,
        })),
      })),
    };

    // Title detail is not user-specific (eligibility is provider+country scoped) — safe for public cache.
    return NextResponse.json(response, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
    });
  } catch (err) {
    console.error("[GET /api/titles/:id]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
