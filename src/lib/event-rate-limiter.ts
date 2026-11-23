/**
 * DB-backed per-user rate limiter for interaction events.
 *
 * Uses INSERT ... ON CONFLICT DO UPDATE to atomically increment a counter
 * in the event_rate_limits table. Works correctly across multiple Vercel
 * serverless instances (unlike the previous in-process Map implementation).
 *
 * Purpose: prevent a single user from flooding the events table with thousands
 * of rapid POST /api/events calls (accidental or malicious).
 *
 * Limits: EVENT_RATE_LIMIT events per 1-minute window per userId.
 *
 * Failure mode: fails open — if the DB is unavailable, the request is allowed.
 * This is acceptable for analytics events where a brief over-quota burst is
 * less harmful than blocking legitimate requests during a DB hiccup.
 */

import { sql } from "drizzle-orm";
import type { Db } from "./db";

const EVENT_RATE_LIMIT = 60; // max events per window

export interface EventRateLimitResult {
  allowed: boolean;
  remaining: number;
  resetInSeconds: number;
}

function currentWindowMinute(): number {
  return Math.floor(Date.now() / 60_000);
}

function secondsUntilWindowReset(): number {
  return Math.ceil(60 - (Date.now() / 1000) % 60);
}

/**
 * Checks and increments the rate limit counter for the given userId.
 *
 * @param db     - Drizzle DB instance (transaction pooler — no DDL, no prepared statements)
 * @param userId - Authenticated user's UUID from the Supabase session
 */
export async function checkEventRateLimit(
  db: Db,
  userId: string,
): Promise<EventRateLimitResult> {
  try {
    const window = currentWindowMinute();
    const reset = secondsUntilWindowReset();

    // Atomically insert or increment the counter for this user + window
    const result = await db.execute<{ count: number }>(
      sql`
        INSERT INTO event_rate_limits (user_id, window_minute, count)
        VALUES (${userId}, ${window}, 1)
        ON CONFLICT (user_id, window_minute)
        DO UPDATE SET count = event_rate_limits.count + 1
        RETURNING count
      `,
    );

    const count = (result[0] as { count: number } | undefined)?.count ?? 1;
    const allowed = count <= EVENT_RATE_LIMIT;
    const remaining = Math.max(0, EVENT_RATE_LIMIT - count);

    // Best-effort cleanup of old windows (non-blocking, non-fatal)
    const oldWindow = window - 120; // 2 hours ago
    db.execute(
      sql`DELETE FROM event_rate_limits WHERE window_minute < ${oldWindow}`,
    ).catch(() => { /* ignore cleanup errors */ });

    return { allowed, remaining, resetInSeconds: reset };
  } catch {
    // DB unavailable — fail open. Analytics events pass through.
    //
    // This is safe because:
    //   1. Interaction events are analytics-only and not security-sensitive.
    //   2. The consent gate (profiles.tracking_consent) is enforced independently
    //      inside recordEvent() even when rate limiting is bypassed.
    //   3. The endpoint only INSERTs to interaction_events — no reads, no writes to
    //      other users' data.
    //   4. A brief over-quota burst during a DB hiccup is recoverable and far less
    //      harmful than blocking legitimate analytics from all users.
    //
    // This would NOT be acceptable for security-sensitive operations (deletion,
    // account changes, payment) which must fail closed on DB error.
    return { allowed: true, remaining: EVENT_RATE_LIMIT - 1, resetInSeconds: secondsUntilWindowReset() };
  }
}
