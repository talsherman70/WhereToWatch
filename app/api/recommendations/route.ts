/**
 * GET /api/recommendations
 *
 * Returns personalized homepage recommendation sections.
 *
 * Query parameters:
 *   providers  — comma-separated provider slugs (required)
 *   country    — 2-letter country code (default: IL)
 *   limit      — items per section (default: 20, max: 50)
 *
 * Response:
 *   { sections: RecommendationSection[] }
 *
 * Authentication: optional — uses getAuthUserId() (null = guest / cold-start).
 * All items are subscription-eligible in the given country for the given providers.
 */

import { NextResponse } from "next/server";
import { getDb } from "../../../src/lib/db";
import {
  getActiveUserId,
  parseCountry,
  parseLimit,
  parseProviderSlugs,
  resolveProviders,
} from "../../../src/lib/api-helpers";
import { buildHomepageSections } from "../../../src/modules/recommendations/sections";
import type { TitleListItem } from "../../../src/modules/catalog/browse";

export const dynamic = "force-dynamic";

/** Serializes all Date fields in availability to ISO strings. */
function serializeItems(items: TitleListItem[]): unknown[] {
  return items.map((item) => ({
    ...item,
    availability: item.availability.map((a) => ({
      ...a,
      checkedAt:
        a.checkedAt instanceof Date
          ? a.checkedAt.toISOString()
          : a.checkedAt,
    })),
  }));
}

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);

  const rawSlugs = parseProviderSlugs(searchParams.get("providers"));
  const countryCode = parseCountry(searchParams.get("country"));
  const limit = parseLimit(searchParams.get("limit"));

  const db = getDb();
  // getActiveUserId returns null for unauthenticated users AND tombstoned accounts.
  // Both cases fall through to guest behavior (no personalization) — correct for
  // a tombstoned user whose data is already wiped.
  const [providersResult, userId] = await Promise.all([
    resolveProviders(db, rawSlugs),
    getActiveUserId(db),
  ]);

  if (providersResult instanceof NextResponse) return providersResult;

  const { providerIds } = providersResult;

  const sections = await buildHomepageSections(db, {
    userId,
    providerIds,
    countryCode,
    limit,
  });

  const serializedSections = sections.map((section) => ({
    ...section,
    items: serializeItems(section.items),
  }));

  // Guest sections are not personalized — safe to cache publicly.
  // Auth'd sections are user-specific — must not be shared.
  const cacheHeader = userId
    ? "private, no-store"
    : "public, s-maxage=120, stale-while-revalidate=300";

  return NextResponse.json(
    { sections: serializedSections },
    { headers: { "Cache-Control": cacheHeader } },
  );
}
