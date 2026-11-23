/**
 * DB-backed rate limiting for the AI search endpoint (M4).
 *
 * Uses a sliding-window-by-minute approach stored in the search_rate_limits table.
 * IP addresses are hashed (SHA-256) before storage for privacy.
 *
 * Works correctly across multiple serverless instances (unlike in-memory approaches).
 */

import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import type { Db } from "../../lib/db";

/** Hashes an IP address for privacy before storing in DB */
export function hashIp(ip: string): string {
  return createHash("sha256").update(ip, "utf8").digest("hex").slice(0, 32);
}

/** Current window (truncated to minute) as unix seconds / 60 */
function currentWindowMinute(): number {
  return Math.floor(Date.now() / 60_000);
}

/** Default: 20 AI search requests per IP per minute */
function getMaxRpm(): number {
  const raw = process.env.SEARCH_RATE_LIMIT_RPM;
  if (!raw) return 20;
  const n = parseInt(raw, 10);
  return isNaN(n) || n <= 0 ? 20 : n;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the current window resets */
  resetInSeconds: number;
}

/**
 * Checks and increments the rate limit counter for the given IP hash.
 *
 * Uses INSERT ... ON CONFLICT DO UPDATE to atomically increment the counter.
 * Returns whether the request is allowed and remaining quota.
 */
export async function checkRateLimit(
  db: Db,
  ipHash: string,
): Promise<RateLimitResult> {
  const window = currentWindowMinute();
  const maxRpm = getMaxRpm();
  const secondsIntoWindow = (Date.now() / 1000) % 60;
  const resetInSeconds = Math.ceil(60 - secondsIntoWindow);

  // Atomically insert or increment the counter for this IP + window
  const result = await db.execute<{ count: number }>(
    sql`
      INSERT INTO search_rate_limits (ip_hash, window_minute, count)
      VALUES (${ipHash}, ${window}, 1)
      ON CONFLICT (ip_hash, window_minute)
      DO UPDATE SET count = search_rate_limits.count + 1
      RETURNING count
    `,
  );

  const count = (result[0] as { count: number } | undefined)?.count ?? 1;
  const allowed = count <= maxRpm;
  const remaining = Math.max(0, maxRpm - count);

  // Best-effort cleanup of old windows (non-blocking, non-fatal)
  const oldWindow = window - 120; // 2 hours ago
  db.execute(
    sql`DELETE FROM search_rate_limits WHERE window_minute < ${oldWindow}`,
  ).catch(() => {/* ignore cleanup errors */});

  return { allowed, remaining, resetInSeconds };
}

/**
 * Extracts the client IP from Next.js request headers.
 * Falls back to "unknown" if no IP header is present.
 */
export function extractIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    headers.get("x-real-ip") ??
    "unknown"
  );
}
