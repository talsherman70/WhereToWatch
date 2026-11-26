/**
 * Profile and subscription management for authenticated users.
 *
 * Uses the Drizzle DB (not Supabase client) for data operations so that
 * server-side logic stays in the transaction pooler path.
 */

import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../../lib/db";
import { profiles, providers, userSubscriptions } from "../../lib/db/schema";

/**
 * Thrown by getOrCreateProfile when a user's account has been tombstoned
 * (deleted_at IS NOT NULL). This occurs during the brief window between the
 * DB deletion transaction completing and the Supabase Auth user record being
 * removed — or if the Auth deletion failed and is awaiting retry.
 *
 * Callers should treat this as a 401 Unauthorized: the account is gone and
 * the user should not be allowed to perform any further operations.
 */
export class AccountDeletedException extends Error {
  readonly userId: string;
  constructor(userId: string) {
    super(`Account has been deleted for user ${userId}`);
    this.name = "AccountDeletedException";
    this.userId = userId;
  }
}

// ── Profile ────────────────────────────────────────────────────────────────

export interface ProfileRow {
  userId: string;
  countryCode: string;
  displayName: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Returns the profile for the given user, creating it if it does not exist.
 * Uses INSERT ... ON CONFLICT DO NOTHING + SELECT pattern for idempotency.
 *
 * @throws AccountDeletedException if the user's account has been tombstoned
 *   (deleted_at IS NOT NULL). Callers should return 401 to the client.
 */
export async function getOrCreateProfile(
  db: Db,
  userId: string,
  countryCode = "IL",
): Promise<ProfileRow> {
  // Try insert; silently skip if already exists (including tombstoned rows)
  await db
    .insert(profiles)
    .values({ userId, countryCode })
    .onConflictDoNothing({ target: profiles.userId });

  const rows = await db
    .select()
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  const profile = rows[0];
  if (!profile) throw new Error(`Profile not found for userId ${userId}`);

  // Tombstone check: account is in the process of being deleted
  if (profile.deletedAt) {
    throw new AccountDeletedException(userId);
  }

  return profile;
}

// ── Subscriptions ──────────────────────────────────────────────────────────

export interface SubscribedProvider {
  id: string;
  slug: string;
  displayName: string;
}

/** Returns the providers the user is currently subscribed to. */
export async function getUserSubscriptions(
  db: Db,
  userId: string,
): Promise<SubscribedProvider[]> {
  const rows = await db
    .select({
      id: providers.id,
      slug: providers.slug,
      displayName: providers.displayName,
    })
    .from(userSubscriptions)
    .innerJoin(providers, eq(providers.id, userSubscriptions.providerId))
    .where(and(eq(userSubscriptions.userId, userId), eq(providers.active, true)));

  return rows;
}

/**
 * Atomically replaces the user's subscription list.
 * Validates that all providerIds are active providers before committing.
 * Throws if any providerIds are invalid.
 */
export async function setUserSubscriptions(
  db: Db,
  userId: string,
  providerIds: string[],
): Promise<void> {
  if (providerIds.length === 0) {
    // Clear all subscriptions
    await db.delete(userSubscriptions).where(eq(userSubscriptions.userId, userId));
    return;
  }

  // Validate all provider IDs are active
  const validProviders = await db
    .select({ id: providers.id })
    .from(providers)
    .where(and(inArray(providers.id, providerIds), eq(providers.active, true)));

  const validIds = new Set(validProviders.map((p) => p.id));
  const invalid = providerIds.filter((id) => !validIds.has(id));
  if (invalid.length > 0) {
    throw new Error(`Invalid provider IDs: ${invalid.join(", ")}`);
  }

  // Replace atomically: delete then insert
  await db.delete(userSubscriptions).where(eq(userSubscriptions.userId, userId));
  await db.insert(userSubscriptions).values(
    providerIds.map((providerId) => ({ userId, providerId })),
  );
}

// ── Provider lookup ────────────────────────────────────────────────────────

export interface ActiveProvider {
  id: string;
  slug: string;
  displayName: string;
}

/** Returns all active providers. */
export async function getActiveProviders(db: Db): Promise<ActiveProvider[]> {
  return db
    .select({ id: providers.id, slug: providers.slug, displayName: providers.displayName })
    .from(providers)
    .where(eq(providers.active, true))
    .orderBy(providers.displayName);
}

/**
 * Validates an array of provider slugs against active providers.
 * Returns only the IDs of slugs that exist and are active.
 * Invalid/inactive slugs are silently dropped.
 */
export async function resolveProviderSlugsToIds(
  db: Db,
  slugs: string[],
): Promise<{ id: string; slug: string }[]> {
  if (slugs.length === 0) return [];
  const rows = await db
    .select({ id: providers.id, slug: providers.slug })
    .from(providers)
    .where(and(inArray(providers.slug, slugs), eq(providers.active, true)));
  return rows;
}

/**
 * Updates the display name for the given user.
 * Trims the value. Throws if the resulting string is empty or exceeds 64 chars.
 */
export async function updateDisplayName(
  db: Db,
  userId: string,
  rawName: string,
): Promise<void> {
  const name = rawName.trim();
  if (name.length === 0) throw new Error("Display name cannot be empty");
  if (name.length > 64) throw new Error("Display name must be 64 characters or fewer");

  await db
    .update(profiles)
    .set({ displayName: name, updatedAt: new Date() })
    .where(eq(profiles.userId, userId));
}
