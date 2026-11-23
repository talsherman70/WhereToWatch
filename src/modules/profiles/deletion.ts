/**
 * Account deletion service.
 *
 * Implements a two-phase deletion to handle the fact that PostgreSQL transactions
 * cannot atomically include Supabase Auth Admin API calls:
 *
 * Phase 1 (atomic DB transaction):
 *   - Delete all user-scoped data rows explicitly.
 *   - Set profiles.deleted_at (tombstone) — does NOT delete the profile row yet.
 *   - If this transaction fails, the account is fully intact; the error is surfaced.
 *
 * Phase 2 (outside transaction, best-effort):
 *   - Revoke all active Supabase sessions for the user (signOut global scope).
 *   - Delete the Supabase Auth user record.
 *   - If Auth deletion succeeds: remove the tombstone profile row.
 *   - If Auth deletion fails: log the userId for retry by the cleanup job (CP4).
 *     The tombstone + empty data means the user cannot access anything, even if
 *     a short-lived JWT is still technically valid.
 *
 * Security invariant:
 *   - Phase 1 always completes before Phase 2 is attempted.
 *   - If Phase 2 fails, the user's data is already gone and sessions are revoked.
 *   - The tombstone row allows the cleanup job to safely retry Auth deletion.
 *   - interaction_events has no FK to profiles — must be deleted explicitly.
 */

import { eq, sql } from "drizzle-orm";
import type { Db } from "../../lib/db";
import {
  interactionEvents,
  profiles,
  userPreferences,
  userRatings,
  userSubscriptions,
  userTitleStates,
} from "../../lib/db/schema";
import { createSupabaseAdminClient } from "../../lib/supabase/admin";

export interface DeletionResult {
  /** true if all user data was deleted and the Auth record was removed */
  success: boolean;
  /**
   * true when the DB phase succeeded but Supabase Auth deletion failed.
   * The tombstone is retained; the cleanup job (CP4) will retry Auth deletion.
   */
  authDeletionFailed: boolean;
}

/**
 * Deletes all data for the given authenticated user and removes their
 * Supabase Auth account.
 *
 * @param db     - Drizzle DB instance (transaction pooler)
 * @param userId - Authenticated user's UUID (from Supabase session — never from client input)
 */
export async function deleteUserAccount(
  db: Db,
  userId: string,
): Promise<DeletionResult> {
  // ── Phase 1: atomic DB transaction ────────────────────────────────────────
  // Delete all user data and set the tombstone. This is fully atomic and
  // reversible within the transaction boundary (but not rolled back after commit).
  await db.transaction(async (tx) => {
    // interaction_events: no FK to profiles — must be deleted explicitly.
    await tx
      .delete(interactionEvents)
      .where(eq(interactionEvents.userId, userId));

    // The following tables have ON DELETE CASCADE via FK to profiles.userId,
    // but we delete them explicitly for clarity and testability.
    await tx.delete(userRatings).where(eq(userRatings.userId, userId));
    await tx.delete(userTitleStates).where(eq(userTitleStates.userId, userId));
    await tx.delete(userPreferences).where(eq(userPreferences.userId, userId));
    await tx.delete(userSubscriptions).where(eq(userSubscriptions.userId, userId));

    // Tombstone the profile row. The row is NOT deleted here — it must survive
    // until Phase 2 succeeds so the cleanup job can find it and retry if needed.
    await tx
      .update(profiles)
      .set({ deletedAt: sql`NOW()` })
      .where(eq(profiles.userId, userId));
  });

  // ── Phase 2: Supabase Auth operations (outside transaction) ───────────────
  const adminClient = createSupabaseAdminClient();

  // Revoke all active sessions for the user. This invalidates refresh tokens
  // immediately. Access tokens (JWTs) are short-lived (~1 hour) and cannot be
  // explicitly revoked — the tombstone on profiles blocks any further operations.
  try {
    await adminClient.auth.admin.signOut(userId);
  } catch (revokeErr) {
    // Non-fatal: session will expire naturally; deleted_at blocks new requests.
    console.warn(`[deleteUserAccount] Session revocation failed for ${userId}:`, revokeErr);
  }

  // Delete the Supabase Auth user record.
  try {
    const { error } = await adminClient.auth.admin.deleteUser(userId);
    if (error) throw error;
  } catch (err) {
    // Auth deletion failed. The tombstone is retained for the cleanup job.
    // The user's data is already wiped; sessions are revoked.
    // Cleanup retry: retryOrphanedDeletions() in src/modules/profiles/cleanup.ts.
    // Cron scheduling is deferred to CP4/M6-C.
    console.error(
      `[deleteUserAccount] Auth user deletion failed for ${userId}. ` +
        `Tombstone retained for cleanup job retry (CP4/M6-C).`,
      err,
    );
    return { success: false, authDeletionFailed: true };
  }

  // Auth deletion succeeded — remove the tombstone row.
  await db.delete(profiles).where(eq(profiles.userId, userId));

  return { success: true, authDeletionFailed: false };
}
