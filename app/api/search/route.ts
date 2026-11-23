/**
 * GET /api/search
 *
 * Unified search: lexical + semantic (hybrid) with subscription eligibility filter.
 *
 * Query params:
 *   q           — required; search query (1–500 chars)
 *   providers   — required; comma-separated provider slugs
 *   country     — 2-letter country code; default IL
 *   type        — MOVIE | SERIES (optional)
 *   cursor      — opaque pagination cursor
 *   limit       — 1–50; default 20
 *
 * M4: Routes queries to LEXICAL or HYBRID based on query signals.
 * Rate-limited to SEARCH_RATE_LIMIT_RPM (default 20) AI requests per IP per minute.
 * Falls back to lexical-only if OpenAI is unavailable (FR-025).
 *
 * API-004 (SPEC §8)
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
import { hybridSearch } from "../../../src/modules/search/hybrid";
import { checkRateLimit, extractIp, hashIp } from "../../../src/modules/search/rate-limit";
import { recordEvent } from "../../../src/modules/interactions/events";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;

    const q = searchParams.get("q") ?? "";
    if (!q.trim()) {
      return NextResponse.json({ error: "q is required" }, { status: 400 });
    }
    if (q.length > 500) {
      return NextResponse.json(
        { error: "q must be 500 characters or fewer" },
        { status: 400 },
      );
    }

    const rawSlugs = parseProviderSlugs(searchParams.get("providers"));
    const country = parseCountry(searchParams.get("country"));
    const type = searchParams.get("type") as "MOVIE" | "SERIES" | null;
    const cursor = searchParams.get("cursor") ?? undefined;
    const limit = parseLimit(searchParams.get("limit"));

    if (type && type !== "MOVIE" && type !== "SERIES") {
      return NextResponse.json(
        { error: "type must be MOVIE or SERIES" },
        { status: 400 },
      );
    }

    const db = getDb();
    const [resolved, userId] = await Promise.all([
      resolveProviders(db, rawSlugs),
      getAuthUserId(),
    ]);
    if (resolved instanceof NextResponse) return resolved;
    const { providerIds } = resolved;

    // Rate limit AI search requests per IP.
    // Falls back to allow-all if search_rate_limits table doesn't exist yet
    // (i.e., migration 0002 not yet applied). Avoids hard 500 during setup.
    const ip = extractIp(req.headers);
    const ipHash = hashIp(ip);
    const rateLimit = await checkRateLimit(db, ipHash).catch(() => ({
      allowed: true,
      remaining: 20,
      resetInSeconds: 60,
    }));

    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many search requests. Please slow down." },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimit.resetInSeconds),
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": String(rateLimit.resetInSeconds),
          },
        },
      );
    }

    const result = await hybridSearch(db, {
      query: q,
      providerIds,
      countryCode: country,
      type: type ?? undefined,
      cursor,
      limit,
    });

    const items = result.items.map((item) => ({
      ...item,
      availability: item.availability.map((a) => ({
        ...a,
        checkedAt: a.checkedAt instanceof Date ? a.checkedAt.toISOString() : a.checkedAt,
        warning: a.status === "STALE" ? staleWarning(a.checkedAt) : undefined,
      })),
    }));

    // Fire-and-forget search_performed event for authenticated users.
    // Raw query is NOT stored; only metadata (length, mode, result count).
    if (userId) {
      void recordEvent(db, userId, "search_performed", {
        payload: {
          queryLength: q.length,
          searchMode: result.searchMode,
          resultCount: result.items.length,
        },
      });
    }

    return NextResponse.json(
      {
        items,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
        searchMode: result.searchMode,
        degraded: result.degraded,
      },
      {
        headers: {
          "X-RateLimit-Remaining": String(rateLimit.remaining),
        },
      },
    );
  } catch (err) {
    console.error("[GET /api/search]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
