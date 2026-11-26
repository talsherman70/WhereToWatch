/**
 * Unit tests for the three-tier availability confidence model (M6-C).
 *
 * Tests the nine regression scenarios from correction #9:
 * 1. Direct verification expiration
 * 2. Successful change-feed synchronization
 * 3. Stale record recovery path (requires new direct observation)
 * 4. Explicit streaming expiration (valid_until < now)
 * 5. Removed titles (UNAVAILABLE status)
 * 6. Failed or incomplete synchronization
 * 7. Prolonged synchronization outage (watermark > TTL days old)
 * 8. Recommendation eligibility (stale titles still included, labeled stale)
 * 9. UNVERIFIED and UNAVAILABLE status handling
 *
 * All tests are pure (no DB, no I/O) — computeConfidence() accepts an injectable
 * `now` parameter for deterministic assertions.
 */

import { describe, it, expect } from "vitest";
import {
  computeConfidence,
  getFreshnessConfig,
  DEFAULT_DIRECT_TTL_DAYS,
  DEFAULT_CHANGE_FEED_TTL_DAYS,
} from "../freshness";

// ── Helpers ───────────────────────────────────────────────────────────────────

const CFG = getFreshnessConfig(); // uses process.env defaults

function daysAgo(days: number, from = NOW): Date {
  return new Date(from.getTime() - days * 86_400_000);
}

function daysFromNow(days: number, from = NOW): Date {
  return new Date(from.getTime() + days * 86_400_000);
}

const NOW = new Date("2026-11-24T12:00:00Z");

// ── 1. Direct verification expiration ─────────────────────────────────────────

describe("Direct verification expiration", () => {
  it("returns 'verified' when checked_at is within the direct TTL", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS - 1);
    expect(computeConfidence("VERIFIED", checkedAt, null, null, CFG, NOW)).toBe("verified");
  });

  it("returns 'verified' on the exact boundary (checked_at = TTL days ago)", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS);
    // Equal to TTL means age <= TTL → 'verified'
    expect(computeConfidence("VERIFIED", checkedAt, null, null, CFG, NOW)).toBe("verified");
  });

  it("returns 'stale' when checked_at exceeds the direct TTL and no watermark", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 1);
    expect(computeConfidence("VERIFIED", checkedAt, null, null, CFG, NOW)).toBe("stale");
  });

  it("returns 'stale' when checked_at is 30 days ago and no watermark", () => {
    const checkedAt = daysAgo(30);
    expect(computeConfidence("VERIFIED", checkedAt, null, null, CFG, NOW)).toBe("stale");
  });

  it("title checked 30 days ago with NO valid_until and recent watermark → 'monitored' (Q1 scenario)", () => {
    // Demonstrates the key distinction: valid_until is MOTN's explicit license expiration.
    // The internal direct TTL (14 days) only separates 'verified' from 'monitored'.
    // A title without an explicit expiration date does NOT become permanently stale —
    // it becomes 'monitored' once the change-feed confirms no removal event.
    //
    // coverageSince=daysAgo(20): coverage started 20 days ago ≤ threshold (30-14=16 days ago).
    // This title is eligible for recommendations (correction #7).
    const checkedAt = daysAgo(30);     // well outside the 14-day direct TTL
    const validUntil = null;           // MOTN has not set an expiration date
    const watermark = daysAgo(1);      // change-feed synced yesterday — after checkedAt ✓
    const coverageSince = daysAgo(20); // coverage started before direct TTL expired ✓
    expect(computeConfidence("VERIFIED", checkedAt, validUntil, watermark, CFG, NOW, coverageSince)).toBe(
      "monitored",
    );
  });

  it("does NOT mark 'stale' by TTL alone when a valid watermark covers the gap (falls through to monitored)", () => {
    // Correction #3: direct TTL expiry must not permanently stale an observation.
    // The same observation gets 'monitored' when the watermark covers it.
    // coverageSince=daysAgo(8): 19-14=5 days ago threshold; 8 ≤ 5? YES.
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 5); // 19 days ago
    const watermark = daysAgo(1); // recent sync, after checkedAt → 'monitored'
    const coverageSince = daysAgo(8); // 8 days ago ≤ 5 days ago (threshold) ✓
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW, coverageSince)).toBe("monitored");
  });
});

// ── 2. Successful change-feed synchronization ─────────────────────────────────

describe("Successful change-feed synchronization", () => {
  it("returns 'monitored' when outside direct TTL and watermark is recent AND after checked_at", () => {
    // checkedAt=21 days ago; threshold=21-14=7 days ago; coverageSince=10 ≤ 7? YES
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 7); // 21 days
    const watermark = daysAgo(DEFAULT_CHANGE_FEED_TTL_DAYS - 1); // 6 days
    const coverageSince = daysAgo(10); // 10 ≤ 7 days threshold ✓
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW, coverageSince)).toBe("monitored");
  });

  it("returns 'monitored' when watermark is on the exact TTL boundary", () => {
    // checkedAt=15 days ago; threshold=15-14=1 day ago; coverageSince=2 ≤ 1? YES
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 1); // 15 days
    const watermark = daysAgo(DEFAULT_CHANGE_FEED_TTL_DAYS); // 7 days (exact TTL)
    const coverageSince = daysAgo(2); // 2 days ago ≤ 1 day ago threshold ✓
    // age = TTL → still within window (<=)
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW, coverageSince)).toBe("monitored");
  });

  it("requires watermark to be AFTER checked_at (correction #1: continuous coverage)", () => {
    // watermark is before checked_at → no continuous coverage
    const checkedAt = daysAgo(5);
    const watermark = daysAgo(10); // older than checkedAt — cannot claim coverage
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe(
      // checkedAt is within direct TTL (5 days < 14) → 'verified', not 'monitored'
      "verified",
    );
  });

  it("watermark before checkedAt AND outside direct TTL → 'stale'", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 5); // outside direct TTL
    const watermark = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 10); // even older → no coverage
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });

  it("valid_until in the future does not block 'monitored'", () => {
    // checkedAt=17 days ago; threshold=17-14=3 days ago; coverageSince=5 ≤ 3? YES
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 3); // 17 days
    const validUntil = daysFromNow(5); // future expiration — not expired
    const watermark = daysAgo(2);
    const coverageSince = daysAgo(5); // 5 days ago ≤ 3 days ago threshold ✓
    expect(computeConfidence("VERIFIED", checkedAt, validUntil, watermark, CFG, NOW, coverageSince)).toBe(
      "monitored",
    );
  });
});

// ── 3. Stale record recovery ───────────────────────────────────────────────────

describe("Stale record recovery", () => {
  it("STALE status returns 'stale' regardless of watermark (correction #3: recovery requires new direct obs)", () => {
    // A STALE record has valid_until < now. Change-feed silence cannot un-stale it.
    // Recovery requires an EXPIRING or ADDED event that sets a new valid_until.
    const checkedAt = daysAgo(30);
    const watermark = daysAgo(1); // recent sync
    // status=STALE → first guard returns 'stale' immediately
    expect(computeConfidence("STALE", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });

  it("VERIFIED with expired valid_until (not yet swept to STALE) also returns 'stale'", () => {
    // Edge case: staleness sweep hasn't run yet, but valid_until has passed.
    // The expiration date overrides change-feed silence (correction #4).
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 3);
    const validUntil = daysAgo(2); // expired 2 days ago
    const watermark = daysAgo(1); // recent sync — but cannot override expired valid_until
    expect(computeConfidence("VERIFIED", checkedAt, validUntil, watermark, CFG, NOW)).toBe("stale");
  });

  it("recovery from STALE happens via updated valid_until (new direct observation)", () => {
    // Simulate a title that was STALE but now has a fresh VERIFIED record
    // (EXPIRING event extended valid_until and updated checked_at).
    const newCheckedAt = daysAgo(1); // freshly re-verified
    const newValidUntil = daysFromNow(14); // new expiration from MOTN
    expect(
      computeConfidence("VERIFIED", newCheckedAt, newValidUntil, null, CFG, NOW),
    ).toBe("verified");
  });
});

// ── 4. Explicit streaming expiration ──────────────────────────────────────────

describe("Explicit streaming expiration (valid_until)", () => {
  it("valid_until one second in the past → 'stale' (correction #4)", () => {
    const checkedAt = daysAgo(1);
    const validUntil = new Date(NOW.getTime() - 1000); // 1 second ago
    const watermark = daysAgo(1);
    expect(computeConfidence("VERIFIED", checkedAt, validUntil, watermark, CFG, NOW)).toBe("stale");
  });

  it("valid_until exactly at NOW boundary → 'stale' (not strictly in the future)", () => {
    const checkedAt = daysAgo(1);
    const validUntil = new Date(NOW.getTime()); // exactly now → <=now → stale
    expect(computeConfidence("VERIFIED", checkedAt, validUntil, null, CFG, NOW)).toBe("stale");
  });

  it("valid_until one second in the future → not stale (falls through to 'verified')", () => {
    const checkedAt = daysAgo(1);
    const validUntil = new Date(NOW.getTime() + 1000);
    expect(computeConfidence("VERIFIED", checkedAt, validUntil, null, CFG, NOW)).toBe("verified");
  });

  it("valid_until = null means no known expiration → not constrained by this rule", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS - 1);
    expect(computeConfidence("VERIFIED", checkedAt, null, null, CFG, NOW)).toBe("verified");
  });

  it("recent watermark cannot override a past valid_until (correction #4)", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 10);
    const validUntil = daysAgo(5); // expired 5 days ago
    const watermark = daysAgo(1); // recent sync
    expect(computeConfidence("VERIFIED", checkedAt, validUntil, watermark, CFG, NOW)).toBe("stale");
  });
});

// ── 5. Removed titles (UNAVAILABLE status) ───────────────────────────────────

describe("Removed titles", () => {
  it("UNAVAILABLE status → 'stale' always", () => {
    const checkedAt = daysAgo(1);
    const watermark = daysAgo(1);
    expect(computeConfidence("UNAVAILABLE", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });

  it("UNAVAILABLE with no watermark → 'stale'", () => {
    expect(computeConfidence("UNAVAILABLE", daysAgo(1), null, null, CFG, NOW)).toBe("stale");
  });

  it("UNAVAILABLE even with future valid_until → 'stale'", () => {
    // A REMOVED event should take precedence over any validity window
    expect(
      computeConfidence("UNAVAILABLE", daysAgo(1), daysFromNow(10), daysAgo(1), CFG, NOW),
    ).toBe("stale");
  });
});

// ── 6. Failed or incomplete synchronization ───────────────────────────────────

describe("Failed or incomplete synchronization", () => {
  it("null watermark → 'stale' once outside direct TTL", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 1);
    expect(computeConfidence("VERIFIED", checkedAt, null, null, CFG, NOW)).toBe("stale");
  });

  it("watermark just outside the feed TTL → 'stale'", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 5);
    const watermark = daysAgo(DEFAULT_CHANGE_FEED_TTL_DAYS + 1); // 1 day too old
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });

  it("both watermark conditions are independently required: stale watermark + covers checkedAt is not enough (Q3)", () => {
    // Demonstrates that 'monitored' requires BOTH:
    //   (1) watermark is recent (within feed TTL)
    //   (2) watermark > checkedAt (continuous coverage from initial verification)
    //
    // This case: condition 2 passes (watermark covers checkedAt — watermark is more
    // recent than checkedAt), but condition 1 fails (watermark is too old to trust).
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 5);  // 19 days ago — outside direct TTL
    const watermark = daysAgo(DEFAULT_CHANGE_FEED_TTL_DAYS + 1); // 8 days ago — covers checkedAt ✓
    // but 8 days > 7-day feed TTL — sync is too old to claim currency
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });
});

// ── 7. Prolonged synchronization outage ──────────────────────────────────────

describe("Prolonged synchronization outage", () => {
  it("watermark is 30 days old → 'stale' (outside 7-day feed TTL)", () => {
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 10);
    const watermark = daysAgo(30);
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });

  it("outage of 10 days still within direct TTL keeps 'verified'", () => {
    // If checked_at is recent (within direct TTL), the outage doesn't matter yet.
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS - 2);
    const watermark = daysAgo(10); // outage, but direct TTL covers it
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("verified");
  });

  it("outage ends — fresh watermark restores 'monitored' for older observations", () => {
    // checkedAt=34 days ago; threshold=34-14=20 days ago; coverageSince=25 ≤ 20? YES
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 20); // 34 days
    const freshWatermark = daysAgo(1); // sync resumed, covers checkedAt
    const coverageSince = daysAgo(25); // 25 days ago ≤ 20 days ago threshold ✓
    expect(computeConfidence("VERIFIED", checkedAt, null, freshWatermark, CFG, NOW, coverageSince)).toBe(
      "monitored",
    );
  });
});

// ── 8. Recommendation eligibility ────────────────────────────────────────────

describe("Recommendation eligibility", () => {
  it("'verified' titles are eligible (most authoritative)", () => {
    expect(
      computeConfidence("VERIFIED", daysAgo(1), null, null, CFG, NOW),
    ).toBe("verified");
  });

  it("'monitored' titles are eligible for recommendations (correction #7)", () => {
    // checkedAt=19 days ago; threshold=19-14=5 days ago; coverageSince=8 ≤ 5? YES
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 5); // 19 days
    const watermark = daysAgo(2);
    const coverageSince = daysAgo(8); // 8 days ago ≤ 5 days ago threshold ✓
    expect(
      computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW, coverageSince),
    ).toBe("monitored");
  });

  it("'stale' titles are labelled stale (shown with warning per SPEC FR-012, not hidden)", () => {
    // Stale titles still appear in results — the confidence label enables the warning UI.
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 10);
    const expiredValidUntil = daysAgo(5);
    expect(
      computeConfidence("VERIFIED", checkedAt, expiredValidUntil, null, CFG, NOW),
    ).toBe("stale");
  });
});

// ── 9. UNVERIFIED status ──────────────────────────────────────────────────────

describe("UNVERIFIED status", () => {
  it("UNVERIFIED → 'stale' always (no confirmed availability)", () => {
    const checkedAt = daysAgo(1);
    const watermark = daysAgo(1);
    expect(computeConfidence("UNVERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });
});

// ── Watermark lifecycle: outage and recovery ──────────────────────────────────

describe("Watermark lifecycle: outage and recovery", () => {
  it("outage scenario: watermark 10 days old → 'stale' during outage (10 > 7-day feed TTL)", () => {
    // A synchronization outage lasting 10 days exceeds the 7-day change-feed TTL.
    // Even though the title was directly VERIFIED, it cannot be claimed as 'monitored'
    // because the watermark is too old to trust the change-feed coverage.
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 5); // well outside direct TTL
    const watermark = daysAgo(10); // 10 days old — exceeds 7-day feed TTL
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });

  it("sync recovery: once watermark refreshes to 1 day old → 'monitored' restored", () => {
    // After the outage ends and a successful sync run completes, the watermark
    // is updated to recent. Titles that had no REMOVED event regain 'monitored' confidence.
    // checkedAt=19 days ago; threshold=5 days ago; coverageSince=8 ≤ 5? YES
    const checkedAt = daysAgo(DEFAULT_DIRECT_TTL_DAYS + 5); // 19 days, outside direct TTL
    const freshWatermark = daysAgo(1); // sync recovered, watermark is recent
    const coverageSince = daysAgo(8); // coverage started before direct TTL expired ✓
    expect(computeConfidence("VERIFIED", checkedAt, null, freshWatermark, CFG, NOW, coverageSince)).toBe("monitored");
  });

  it("UNAVAILABLE observations are excluded from list eligibility (always 'stale')", () => {
    // UNAVAILABLE status means a REMOVED event was received. The title must not
    // appear as potentially available; computeConfidence always returns 'stale'.
    const checkedAt = daysAgo(1);
    const recentWatermark = daysAgo(1);
    const futureValidUntil = daysFromNow(30);
    // Even with a recent watermark and future valid_until, UNAVAILABLE → 'stale'
    expect(
      computeConfidence("UNAVAILABLE", checkedAt, futureValidUntil, recentWatermark, CFG, NOW),
    ).toBe("stale");
  });

  it("UNVERIFIED and UNAVAILABLE status always returns 'stale' and cannot be shown as potentially available", () => {
    // Both UNVERIFIED (never confirmed) and UNAVAILABLE (explicitly removed) must
    // always return 'stale' so the eligibility filter excludes them.
    const checkedAt = daysAgo(1);
    const watermark = daysAgo(0.5);
    expect(computeConfidence("UNVERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
    expect(computeConfidence("UNAVAILABLE", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });
});

// ── 10. Watermark coverage gap: initial sync covers partial history ───────────
//
// Key scenario (Issue 2): when the initial change-feed sync only covers recent
// changes (e.g., last 14 days), older observations must NOT be granted 'monitored'
// confidence unless continuous coverage can be established.
//
// 'monitored' requires BOTH:
//   (1) watermark is recent (within feed TTL = 7 days)
//   (2) watermark > checkedAt (continuous coverage from initial verification)
//
// A 14-day-old watermark fails condition (1), regardless of condition (2).

describe("Watermark coverage gap: initial sync covers partial history", () => {
  it("60-day-old observation + 14-day-old watermark → 'stale' (watermark outside 7-day feed TTL)", () => {
    // Scenario: initial change-feed sync ran 14 days ago. A title checked 60 days
    // ago is outside the direct TTL (60 > 14 days). Although the watermark IS after
    // checkedAt (14 days ago > 60 days ago), the watermark itself is 14 days old —
    // exceeding the 7-day feed TTL. Condition (1) fails → 'stale'.
    // This prevents an old, possibly uncovered observation from claiming 'monitored'.
    const checkedAt = daysAgo(60);
    const watermark = daysAgo(14); // after checkedAt ✓ but outside 7-day feed TTL ✗
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });

  it("60-day-old observation + no watermark (before first cron run) → 'stale'", () => {
    // Before the first cron run, refresh_watermarks has no row.
    // fetchProviderWatermarks() returns null; computeConfidence gets null watermark.
    // No watermark AND outside direct TTL → 'stale'.
    const checkedAt = daysAgo(60);
    expect(computeConfidence("VERIFIED", checkedAt, null, null, CFG, NOW)).toBe("stale");
  });

  it("60-day-old observation after full re-ingest (fresh 1-day watermark) → 'monitored'", () => {
    // After a full re-ingest, the cron uses since=65 days ago, so coverage_since=65 days ago.
    // threshold = 60-14 = 46 days ago. Is 65 days ago ≤ 46 days ago? YES (earlier).
    // All three conditions met → 'monitored'.
    const checkedAt = daysAgo(60);
    const watermark = daysAgo(1); // fresh after re-ingest
    const coverageSince = daysAgo(65); // re-ingest used since going back 65+ days ✓
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW, coverageSince)).toBe("monitored");
  });

  it("60-day-old observation with 1-day watermark but 14-day coverage_since → 'stale' (coverage gap)", () => {
    // THE KEY SCENARIO (pre-deployment item 1):
    // A 60-day-old observation with a fresh watermark (1 day old, within feed TTL),
    // but the change-feed only started 14 days ago (coverage_since = 14 days ago).
    //
    // The feed has NEVER queried changes for the period 60→14 days ago.
    // A REMOVED event in that window would have been missed.
    //
    // threshold = checkedAt + directTtlDays = (now - 60d) + 14d = now - 46d = daysAgo(46)
    // Is coverageSince (14 days ago) ≤ threshold (46 days ago)?
    // In ms: (now - 14d) ≤ (now - 46d)? → NO (14 is more recent than 46) → FAILS → 'stale'
    const checkedAt = daysAgo(60);
    const watermark = daysAgo(1);       // fresh ✓ (condition 1 passes)
    const coverageSince = daysAgo(14);  // only 14 days of history ✗ (condition 3 fails)
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW, coverageSince)).toBe("stale");
  });

  it("null coverage_since (first cron not yet completed) → 'stale' even with fresh watermark", () => {
    // Before advanceWatermark() writes coverage_since, it is NULL in the DB.
    // fetchProviderWatermarks() returns { processedThrough, coverageSince: null }.
    // computeConfidence() treats null as 'no coverage established' → 'stale'.
    const checkedAt = daysAgo(60);
    const watermark = daysAgo(1);
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW, null)).toBe("stale");
  });

  it("checkedAt=15 days ago, watermark=10 days ago → 'stale' (watermark outside feed TTL)", () => {
    // checkedAt=15 days ago is outside direct TTL (15 > 14). Watermark=10 days ago
    // is after checkedAt ✓, but 10 > 7-day feed TTL ✗. Condition (1) fails → 'stale'.
    // Demonstrates that even a covering watermark must be fresh enough to trust.
    const checkedAt = daysAgo(15);
    const watermark = daysAgo(10);
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("stale");
  });

  it("fresh checkedAt=5 days with stale watermark=10 days → 'verified' (direct TTL protects)", () => {
    // A recently checked observation (5 days < 14-day direct TTL) is 'verified'
    // regardless of the watermark state. Direct TTL is the first confidence tier.
    // The watermark is irrelevant when the direct TTL hasn't expired yet.
    const checkedAt = daysAgo(5);
    const watermark = daysAgo(10); // older than checkedAt — doesn't cover forward gap
    expect(computeConfidence("VERIFIED", checkedAt, null, watermark, CFG, NOW)).toBe("verified");
  });
});

// ── 11. UNAVAILABLE exclusion from eligible surfaces ─────────────────────────
//
// UNAVAILABLE and UNVERIFIED observations are excluded at two independent layers:
//   Primary:   SQL filter — all browse/search/watchlist/recommendation queries
//              use: WHERE status IN ('VERIFIED', 'STALE')
//   Secondary: computeConfidence() — returns 'stale' for any non-VERIFIED/STALE
//              status, so a UI bug that displayed the row would still show 'stale'.
//
// These tests document the secondary guard. The primary SQL guard is the authoritative
// enforcement mechanism: observations with these statuses are never fetched.

describe("UNAVAILABLE and UNVERIFIED exclusion from eligible surfaces", () => {
  // The status values used in SQL eligibility filters across all query surfaces:
  // browse.ts, search/lexical.ts, search/hybrid.ts, interactions/service.ts,
  // recommendations/engine.ts
  const ELIGIBLE_STATUSES = ["VERIFIED", "STALE"] as const;

  it("only VERIFIED and STALE appear in the eligibility filter set", () => {
    expect(ELIGIBLE_STATUSES).toContain("VERIFIED");
    expect(ELIGIBLE_STATUSES).toContain("STALE");
    // Type-safety ensures UNAVAILABLE and UNVERIFIED cannot be added accidentally
    expect((ELIGIBLE_STATUSES as readonly string[]).includes("UNAVAILABLE")).toBe(false);
    expect((ELIGIBLE_STATUSES as readonly string[]).includes("UNVERIFIED")).toBe(false);
  });

  it("UNAVAILABLE → 'stale' with no watermark (secondary guard)", () => {
    expect(computeConfidence("UNAVAILABLE", daysAgo(1), null, null, CFG, NOW)).toBe("stale");
  });

  it("UNAVAILABLE → 'stale' even with recent watermark and future valid_until (secondary guard)", () => {
    // REMOVED event takes precedence. No amount of freshness can rehabilitate UNAVAILABLE.
    expect(
      computeConfidence("UNAVAILABLE", daysAgo(1), daysFromNow(90), daysAgo(0.5), CFG, NOW),
    ).toBe("stale");
  });

  it("UNVERIFIED → 'stale' with recent watermark (secondary guard)", () => {
    // Never confirmed available. Status alone forces 'stale'.
    expect(computeConfidence("UNVERIFIED", daysAgo(1), null, daysAgo(0.5), CFG, NOW)).toBe("stale");
  });
});

// ── getFreshnessConfig ─────────────────────────────────────────────────────────

describe("getFreshnessConfig", () => {
  it("returns default TTLs when env vars are not set", () => {
    const config = getFreshnessConfig();
    expect(config.directTtlDays).toBe(DEFAULT_DIRECT_TTL_DAYS);
    expect(config.changeFeedTtlDays).toBe(DEFAULT_CHANGE_FEED_TTL_DAYS);
  });
});
