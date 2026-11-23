/**
 * Account deletion cleanup — orphaned tombstone retry.
 *
 * When deleteUserAccount() Phase 2 fails (Auth API error), the profile row retains
 * its tombstone (deleted_at IS NOT NULL) and the Auth user record is not removed.
 * This module retries the Auth deletion for those orphaned tombstones.
 *
 * DEFERRED: Full cron integration is scheduled for CP4 (M6-C).
 * This module provides the function and query so the mechanism is auditable now,
 * and so deletion.ts can reference it rather than leaving recovery implicit.
 *
 * To identify accounts needing retry (safe to run any time):
 *   SELECT user_id, deleted_at
 *   FROM profiles
 *   WHERE deleted_at IS NOT NULL
 *     AND deleted_at < NOW() - INTERVAL '1 hour'
 *   ORDER BY deleted_at ASC;
 *
 * CP4 (M6-C) will:
 *   1. Run retryOrphanedDeletions() on a schedule (Vercel Cron, e.g. hourly).
 *   2. Emit structured logs per retry attempt.
 *   3. Alert after N consecutive failures for the same userId.
 *   4. Add an optional admin API route to trigger a manual retry.
 *
 * Security note:
 *   An orphaned tombstone means the user's data is fully wiped, all sessions
 *   are revoked, and the tombstone blocks any new authenticated operations.
 *   The only remaining risk is a stale Auth record — low severity, fully
 *   recoverable on the next retry run.
 */

import { sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { profiles } from "../../lib/db/schema";
import { createSupabaseAdminClient } from "../../lib/supabase/admin";

export interface OrphanedDeletionResult {
  userId: string;
  retriedAt: Date;
  authDeleted: boolean;
  tombstoneRemoved: boolean;
  error?: string;
}

/**
 * Retries Supabase Auth user deletion for all accounts where:
 *   - profiles.deleted_at IS NOT NULL (tombstone set by deleteUserAccount Phase 1)
 *   - deleted_at is older than maxAge seconds (avoids racing a concurrent deletion)
 *
 * Safe to call repeatedly — idempotent. Auth deleteUser is a no-op if the user
 * no longer exists in Supabase Auth (returns no error for already-deleted users).
 *
 * CP4/M6-C: This function is complete; cron scheduling is deferred to M6-C.
 *
 * @param db      - Drizzle DB instance (transaction pooler or direct connection)
 * @param maxAge  - Only retry tombstones older than this many seconds (default: 1 hour)
 */
export async function retryOrphanedDeletions(
  db: Db,
  maxAge = 3600,
): Promise<OrphanedDeletionResult[]> {
  const cutoff = new Date(Date.now() - maxAge * 1000);

  const orphans = await db
    .select({ userId: profiles.userId, deletedAt: profiles.deletedAt })
    .from(profiles)
    .where(sql`${profiles.deletedAt} IS NOT NULL AND ${profiles.deletedAt} < ${cutoff}`);

  if (orphans.length === 0) return [];

  const adminClient = createSupabaseAdminClient();
  const results: OrphanedDeletionResult[] = [];

  for (const orphan of orphans) {
    const result: OrphanedDeletionResult = {
      userId: orphan.userId,
      retriedAt: new Date(),
      authDeleted: false,
      tombstoneRemoved: false,
    };

    try {
      const { error } = await adminClient.auth.admin.deleteUser(orphan.userId);

      if (error) {
        // Treat "user not found" as success: the Auth user is already gone, which
        // is the goal. The tombstone should still be removed so the cleanup job
        // doesn't retry infinitely.
        //
        // This handles the case where deleteUserAccount() Phase 2 partially
        // succeeded (the Auth API call timed out but the deletion actually happened),
        // or where an admin manually deleted the user from the Supabase dashboard.
        const isAlreadyDeleted =
          error.message?.toLowerCase().includes("user not found") ||
          (error as { status?: number }).status === 404;

        if (!isAlreadyDeleted) {
          throw error;
        }

        console.info(
          `[retryOrphanedDeletions] Auth user ${orphan.userId} already deleted — removing tombstone.`,
        );
      }

      result.authDeleted = true;

      // Auth deletion confirmed (or was already gone) — remove the tombstone row
      await db.delete(profiles).where(sql`${profiles.userId} = ${orphan.userId}`);
      result.tombstoneRemoved = true;
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err);
      console.error(
        `[retryOrphanedDeletions] Auth deletion retry failed for ${orphan.userId}:`,
        err,
      );
    }

    results.push(result);
  }

  return results;
}
