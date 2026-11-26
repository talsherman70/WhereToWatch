/**
 * Profiles integration tests (M6-C display name + account security).
 *
 * Covers:
 *   - display_name persistence: trim, validation, CHECK constraint
 *   - Tombstone protection: getOrCreateProfile throws and blocks updateDisplayName
 *   - Subscription restoration: getUserSubscriptions returns correct slugs
 *   - forceLexical flag: hybridSearch with forceLexical:true returns LEXICAL mode
 *     without calling the embedding API (degraded:false, searchMode:"LEXICAL")
 *
 * SKIP CONDITIONS:
 *   Skipped when DATABASE_URL_UNPOOLED / DATABASE_URL_MIGRATIONS is not set.
 *   Requires a Supabase instance (local or remote) so that auth.users exists.
 *   Run locally with:
 *     DATABASE_URL_UNPOOLED=<connection-string> npx vitest run tests/integration/profiles.test.ts
 *
 * ISOLATION:
 *   Each run inserts a fresh auth.users row with a generated UUID and email.
 *   All test rows are deleted in afterAll (cascade removes profile rows).
 */

import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../../src/lib/db/schema";
import type { Db } from "../../src/lib/db";
import {
  getOrCreateProfile,
  updateDisplayName,
  getUserSubscriptions,
  AccountDeletedException,
} from "../../src/modules/profiles/service";
import { hybridSearch } from "../../src/modules/search/hybrid";
import { resolveProviderSlugsToIds } from "../../src/modules/profiles/service";

const DB_URL = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL_MIGRATIONS;
const SKIP = !DB_URL;

const RUN_ID = Date.now().toString(36);

// ── Test user factory ─────────────────────────────────────────────────────────

function makeTestUserId(): string {
  return randomUUID();
}

function makeTestEmail(label: string): string {
  return `test-${label}-${RUN_ID}@profiles-integration.internal`;
}

/**
 * Inserts a minimal row into auth.users (Supabase schema).
 * The postgres superuser connection has permission to write to auth.*.
 * Supabase requires instance_id, aud, role, and encrypted_password
 * in addition to the basic identity fields.
 *
 * raw_user_meta_data serialization note:
 *   drizzle-orm/postgres-js mutates the shared postgres client options on
 *   construction, replacing options.serializers["3802"] (JSONB) with an
 *   identity function so Drizzle can handle JSON serialization in its own
 *   query builder. After drizzle() runs, sql.json({}) in a raw tagged-template
 *   call passes the Object directly to Buffer.byteLength() → ERR_INVALID_ARG_TYPE.
 *   Fix: pre-serialize to a JSON string and use an explicit ::jsonb server-side
 *   cast. Postgres receives a varchar parameter (OID 1043) — not modified by
 *   Drizzle — and casts it to JSONB.
 */
async function insertAuthUser(
  sql: ReturnType<typeof postgres>,
  userId: string,
  email: string,
  rawMetaData: Record<string, unknown> = {},
): Promise<void> {
  await sql`
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at, raw_user_meta_data
    ) VALUES (
      ${userId},
      ${"00000000-0000-0000-0000-000000000000"},
      ${"authenticated"},
      ${"authenticated"},
      ${email},
      ${""},
      now(), now(), now(), ${JSON.stringify(rawMetaData)}::jsonb
    )
  `;
}

async function deleteAuthUser(
  sql: ReturnType<typeof postgres>,
  userId: string,
): Promise<void> {
  // Cascade removes profiles, subscriptions, etc.
  await sql`DELETE FROM auth.users WHERE id = ${userId}`;
}

// ── Test suite ───────────────────────────────────────────────────────────────

describe.skipIf(SKIP)(
  "Profile operations — display name + tombstone protection (requires DATABASE_URL_UNPOOLED)",
  () => {
    let pgClient: ReturnType<typeof postgres>;
    let db: Db;
    const userIds: string[] = [];

    beforeAll(async () => {
      pgClient = postgres(DB_URL!, { max: 5 });
      db = drizzle(pgClient, { schema }) as Db;
    });

    afterAll(async () => {
      // Remove all test users (profile rows cascade-deleted)
      for (const uid of userIds) {
        await deleteAuthUser(pgClient, uid).catch(() => {/* ignore if already gone */});
      }
      await pgClient.end();
    });

    async function createUser(label: string): Promise<string> {
      const uid = makeTestUserId();
      await insertAuthUser(pgClient, uid, makeTestEmail(label));
      userIds.push(uid);
      return uid;
    }

    // ── Display name: validation ────────────────────────────────────────────

    test("updateDisplayName rejects empty string", async () => {
      const uid = await createUser("empty");
      await getOrCreateProfile(db, uid);
      await expect(updateDisplayName(db, uid, "")).rejects.toThrow(/empty/i);
    });

    test("updateDisplayName rejects string > 64 chars", async () => {
      const uid = await createUser("long");
      await getOrCreateProfile(db, uid);
      await expect(
        updateDisplayName(db, uid, "a".repeat(65)),
      ).rejects.toThrow(/64/);
    });

    test("updateDisplayName rejects whitespace-only string", async () => {
      const uid = await createUser("whitespace");
      await getOrCreateProfile(db, uid);
      await expect(updateDisplayName(db, uid, "   ")).rejects.toThrow(/empty/i);
    });

    test("updateDisplayName trims and stores display name", async () => {
      const uid = await createUser("trim");
      await getOrCreateProfile(db, uid);
      await updateDisplayName(db, uid, "  Alice  ");
      const profile = await getOrCreateProfile(db, uid);
      expect(profile.displayName).toBe("Alice");
    });

    test("updateDisplayName accepts exactly 64 chars", async () => {
      const uid = await createUser("max64");
      await getOrCreateProfile(db, uid);
      const name64 = "a".repeat(64);
      await updateDisplayName(db, uid, name64);
      const profile = await getOrCreateProfile(db, uid);
      expect(profile.displayName).toBe(name64);
    });

    test("getOrCreateProfile creates profile with null displayName for new user", async () => {
      const uid = await createUser("newuser");
      const profile = await getOrCreateProfile(db, uid);
      expect(profile.userId).toBe(uid);
      expect(profile.displayName).toBeNull();
    });

    // ── Tombstone protection ────────────────────────────────────────────────

    test("getOrCreateProfile throws AccountDeletedException for tombstoned account", async () => {
      const uid = await createUser("tombstone-read");
      // Create the profile first
      await getOrCreateProfile(db, uid);
      // Set the tombstone directly (simulates what deleteUserAccount does)
      await pgClient`
        UPDATE profiles SET deleted_at = now() WHERE user_id = ${uid}
      `;
      await expect(getOrCreateProfile(db, uid)).rejects.toThrow(AccountDeletedException);
    });

    test("updateDisplayName blocked on tombstoned account via getOrCreateProfile check", async () => {
      const uid = await createUser("tombstone-write");
      await getOrCreateProfile(db, uid);
      await updateDisplayName(db, uid, "Pre-Delete Name");

      // Tombstone the account
      await pgClient`
        UPDATE profiles SET deleted_at = now() WHERE user_id = ${uid}
      `;

      // Verify the tombstone blocks the update at the route handler level.
      // The PATCH /api/me handler calls getOrCreateProfile before updateDisplayName.
      // Here we test the same precondition directly.
      await expect(getOrCreateProfile(db, uid)).rejects.toThrow(AccountDeletedException);
    });

    // ── Subscription restoration ────────────────────────────────────────────

    test("getUserSubscriptions returns empty array for user with no subscriptions", async () => {
      const uid = await createUser("no-subs");
      await getOrCreateProfile(db, uid);
      const subs = await getUserSubscriptions(db, uid);
      expect(subs).toEqual([]);
    });

    test("getUserSubscriptions returns saved provider slugs after subscription", async () => {
      const uid = await createUser("with-subs");
      await getOrCreateProfile(db, uid);

      // Seed a subscription to netflix (which must exist in the providers table)
      const resolved = await resolveProviderSlugsToIds(db, ["netflix"]);
      if (resolved.length === 0) {
        // netflix not seeded in this DB instance — skip this sub-test
        return;
      }
      const providerId = resolved[0]!.id;

      await pgClient`
        INSERT INTO user_subscriptions (user_id, provider_id)
        VALUES (${uid}, ${providerId})
        ON CONFLICT DO NOTHING
      `;

      const subs = await getUserSubscriptions(db, uid);
      const slugs = subs.map((s) => s.slug);
      expect(slugs).toContain("netflix");
    });
  },
);

// ── hybridSearch — forceLexical controlled test ───────────────────────────────

describe.skipIf(SKIP)(
  "hybridSearch forceLexical flag — controlled rate-limiting degradation (requires DATABASE_URL_UNPOOLED)",
  () => {
    let pgClient: ReturnType<typeof postgres>;
    let db: Db;

    beforeAll(async () => {
      pgClient = postgres(DB_URL!, { max: 2 });
      db = drizzle(pgClient, { schema }) as Db;
    });

    afterAll(async () => {
      await pgClient.end();
    });

    test("forceLexical:true returns LEXICAL mode and degraded:false for a natural-language query", async () => {
      // "psychological thrillers with unexpected endings" is classified as HYBRID
      // by detectQueryRoute. With forceLexical:true the semantic path must be
      // skipped entirely — no embedding API call is made — and the result must
      // reflect that this is NOT a service degradation (degraded:false).
      //
      // If forceLexical were false in a test environment (no embedding API key),
      // the embedding call would fail and degraded would be true. The distinction
      // proves forceLexical bypasses the embedding path rather than just failing it.
      const resolved = await resolveProviderSlugsToIds(db, ["netflix"]);
      const providerIds = resolved.map((p) => p.id);

      // Skip if no providers are seeded
      if (providerIds.length === 0) return;

      const result = await hybridSearch(db, {
        query: "psychological thrillers with unexpected endings",
        providerIds,
        countryCode: "IL",
        limit: 5,
        forceLexical: true,
      });

      expect(result.searchMode).toBe("LEXICAL");
      // forceLexical is a controlled bypass — not an embedding service failure
      expect(result.degraded).toBe(false);
      expect(Array.isArray(result.items)).toBe(true);
    });

    test("forceLexical:false with no embedding API key degrades to LEXICAL with degraded:true", async () => {
      // Verifies the existing FR-025 fallback: when embedding generation fails,
      // the result is LEXICAL + degraded:true — distinct from the forceLexical path.
      //
      // Skip when OPENAI_API_KEY is present: a live API would succeed and change
      // the expected values. We don't want real embedding costs in routine test runs.
      if (process.env.OPENAI_API_KEY) return; // skip — real OpenAI API available

      const resolved = await resolveProviderSlugsToIds(db, ["netflix"]);
      const providerIds = resolved.map((p) => p.id);
      if (providerIds.length === 0) return;

      const result = await hybridSearch(db, {
        query: "psychological thrillers with unexpected endings",
        providerIds,
        countryCode: "IL",
        limit: 5,
        // no forceLexical — will attempt embedding, which will fail in test env
      });

      // Without embedding API, should fall back gracefully
      expect(result.searchMode).toBe("LEXICAL");
      expect(result.degraded).toBe(true);
      expect(Array.isArray(result.items)).toBe(true);
    });

    test("real semantic retrieval returns SEMANTIC mode with results (requires OPENAI_API_KEY + embeddings)", async (ctx) => {
      // Controlled semantic retrieval test.
      //
      // This test only runs when OPENAI_API_KEY is set AND the DB contains
      // title embeddings (generated by scripts/generate-embeddings.ts). It
      // verifies that hybridSearch with a natural-language query:
      //   - routes to SEMANTIC (not LEXICAL)
      //   - returns degraded:false (embedding call succeeded)
      //   - returns at least one result
      //
      // Skip conditions:
      //   - OPENAI_API_KEY absent → embedding call would fail → irrelevant
      //   - no Netflix providers in DB → resolveProviderSlugsToIds returns empty
      //
      // This test is NOT run in CI (no OPENAI_API_KEY) and must be run
      // manually: OPENAI_API_KEY=sk-... DATABASE_URL_UNPOOLED=... npx vitest run
      if (!process.env.OPENAI_API_KEY) ctx.skip(); // explicit skip — not a silent pass

      const resolved = await resolveProviderSlugsToIds(db, ["netflix"]);
      const providerIds = resolved.map((p) => p.id);
      if (providerIds.length === 0) ctx.skip(); // explicit skip — no providers seeded

      // Verify embeddings exist before attempting semantic search
      const [{ count }] = await pgClient<[{ count: string }]>`
        SELECT COUNT(*) AS count FROM title_embeddings WHERE embedding IS NOT NULL
      `;
      if (Number(count) === 0) ctx.skip(); // explicit skip — no embeddings in this DB instance

      const result = await hybridSearch(db, {
        query: "psychological thrillers with unexpected endings",
        providerIds,
        countryCode: "IL",
        limit: 5,
        // forceLexical not set → semantic route attempted
      });

      // With a valid API key and embeddings, the query router classifies
      // "psychological thrillers with unexpected endings" as HYBRID/SEMANTIC.
      expect(result.searchMode).toBe("SEMANTIC");
      // Embedding call succeeded — not a degraded fallback
      expect(result.degraded).toBe(false);
      // Real results returned
      expect(result.items.length).toBeGreaterThan(0);
    });
  },
);
