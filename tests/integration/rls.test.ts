/**
 * RLS integration tests — cross-user data isolation.
 *
 * HOW IT WORKS:
 *   1. The Supabase Admin API creates two real (but isolated) test users in
 *      auth.users. This satisfies the FK constraint on profiles.user_id.
 *   2. The direct postgres connection (service-role) inserts test fixture rows.
 *   3. Each RLS check uses a transaction with:
 *        SET LOCAL ROLE authenticated
 *        SELECT set_config('request.jwt.claims', '{"sub": "<uuid>"}', true)
 *      These mimic an authenticated Supabase client session. auth.uid() reads
 *      from request.jwt.claims->>'sub', so RLS policies are fully exercised.
 *   4. The service-role connection (which bypasses RLS) is ONLY used to insert
 *      fixture data and verify post-test state. The actual authorization checks
 *      run under the authenticated role — not service-role.
 *   5. All test data (auth users + profiles + events) is cleaned up in afterAll.
 *
 * SKIP CONDITIONS:
 *   Skipped when DATABASE_URL_UNPOOLED/DATABASE_URL_MIGRATIONS,
 *   NEXT_PUBLIC_SUPABASE_URL, or SUPABASE_SERVICE_ROLE_KEY are not set.
 *   CI uses mocked data; this test requires a live Supabase project.
 *
 * APPLICATION-LEVEL OWNERSHIP:
 *   Service functions enforce ownership via WHERE user_id = $userId.
 *   Unit-level proof is in src/modules/profiles/__tests__/account-status.test.ts.
 */

import { describe, test, expect, beforeAll, afterAll } from "vitest";
import postgres from "postgres";
import { createClient } from "@supabase/supabase-js";

const DB_URL = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL_MIGRATIONS;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SKIP = !DB_URL || !SUPABASE_URL || !SERVICE_KEY;

// Unique email suffix to prevent collisions between parallel test runs
const RUN_ID = Date.now().toString(36);
const TEST_EMAIL_A = `rls-test-a-${RUN_ID}@test.internal`;
const TEST_EMAIL_B = `rls-test-b-${RUN_ID}@test.internal`;

describe.skipIf(SKIP)(
  "RLS policies — cross-user isolation (requires DATABASE_URL_UNPOOLED + Supabase credentials)",
  () => {
    let sql: ReturnType<typeof postgres>;
    let userAId: string;
    let userBId: string;
    // A real title ID from the catalog (needed for user_title_states FK).
    // May be null if the catalog is empty; the title-state test is skipped in that case.
    let realTitleId: string | null = null;

    beforeAll(async () => {
      // ── Create two isolated test Auth users ──────────────────────────────────
      // These are real rows in auth.users, satisfying the FK constraint on profiles.
      // They are cleaned up in afterAll — no production user data is touched.
      const admin = createClient(SUPABASE_URL!, SERVICE_KEY!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const { data: dataA, error: errA } = await admin.auth.admin.createUser({
        email: TEST_EMAIL_A,
        password: "RlsTest!Pass1",
        email_confirm: true,
      });
      if (errA || !dataA.user) throw new Error(`Failed to create test user A: ${errA?.message}`);
      userAId = dataA.user.id;

      const { data: dataB, error: errB } = await admin.auth.admin.createUser({
        email: TEST_EMAIL_B,
        password: "RlsTest!Pass2",
        email_confirm: true,
      });
      if (errB || !dataB.user) throw new Error(`Failed to create test user B: ${errB?.message}`);
      userBId = dataB.user.id;

      // ── Insert fixture rows via service-role (bypasses RLS) ──────────────────
      sql = postgres(DB_URL!, { max: 1 });

      await sql`
        INSERT INTO profiles (user_id, country_code, tracking_consent)
        VALUES (${userAId}, 'IL', false), (${userBId}, 'IL', false)
        ON CONFLICT (user_id) DO NOTHING
      `;

      // Find a real title ID to satisfy user_title_states FK constraint
      const titleRows = await sql`SELECT id FROM titles LIMIT 1`;
      realTitleId = titleRows[0]?.id ?? null;

      if (realTitleId) {
        await sql`
          INSERT INTO user_title_states (user_id, title_id, watchlisted, watched, hidden)
          VALUES (${userAId}, ${realTitleId}, true, false, false)
          ON CONFLICT (user_id, title_id) DO NOTHING
        `;
      }
    });

    afterAll(async () => {
      if (sql) {
        // Clean up test fixture rows first (FK order)
        await sql`DELETE FROM interaction_events WHERE user_id IN (${userAId}, ${userBId})`.catch(
          () => {},
        );
        await sql`DELETE FROM user_title_states WHERE user_id IN (${userAId}, ${userBId})`.catch(
          () => {},
        );
        await sql`DELETE FROM user_ratings WHERE user_id IN (${userAId}, ${userBId})`.catch(
          () => {},
        );
        await sql`DELETE FROM user_subscriptions WHERE user_id IN (${userAId}, ${userBId})`.catch(
          () => {},
        );
        await sql`DELETE FROM user_preferences WHERE user_id IN (${userAId}, ${userBId})`.catch(
          () => {},
        );
        await sql`DELETE FROM profiles WHERE user_id IN (${userAId}, ${userBId})`.catch(
          () => {},
        );
        await sql.end();
      }

      // Delete the test Auth users (service-role Admin API)
      if (SUPABASE_URL && SERVICE_KEY && userAId) {
        const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        await admin.auth.admin.deleteUser(userAId).catch(() => {});
        if (userBId) await admin.auth.admin.deleteUser(userBId).catch(() => {});
      }
    });

    // ── SELECT isolation ───────────────────────────────────────────────────────

    test("authenticated user cannot SELECT another user's profile row (RLS policy: profiles_select_own)", async () => {
      // Switch to authenticated role with user-B's JWT claims within a transaction.
      // set_config 3rd arg = true → transaction-scoped (equivalent to SET LOCAL).
      const rows = await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userBId })}, true)`;
        return tx`SELECT user_id FROM profiles WHERE user_id = ${userAId}`;
      });

      // RLS "profiles_select_own": user_id = auth.uid() — user-B cannot see user-A's row
      expect(rows).toHaveLength(0);
    });

    test("authenticated user CAN SELECT their own profile row", async () => {
      const rows = await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userAId })}, true)`;
        return tx`SELECT user_id FROM profiles WHERE user_id = ${userAId}`;
      });

      expect(rows).toHaveLength(1);
      expect(rows[0]!.user_id).toBe(userAId);
    });

    test("authenticated user cannot SELECT another user's title state (RLS policy: user_title_states_own)", async () => {
      // User-A has a title state row; user-B should not be able to read it.
      // Skip if the catalog is empty (no title rows to reference).
      if (!realTitleId) {
        console.log("Skipping title state RLS test: catalog is empty");
        return;
      }

      const rows = await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userBId })}, true)`;
        return tx`SELECT user_id FROM user_title_states WHERE user_id = ${userAId}`;
      });

      expect(rows).toHaveLength(0);
    });

    // ── UPDATE isolation ───────────────────────────────────────────────────────

    test("authenticated user cannot UPDATE another user's profile (RLS policy: profiles_update_own)", async () => {
      const updated = await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userBId })}, true)`;
        return tx`UPDATE profiles SET country_code = 'US' WHERE user_id = ${userAId} RETURNING user_id`;
      });

      // 0 rows returned = RLS blocked the update (UPDATE silently affects 0 rows)
      expect(updated).toHaveLength(0);

      // Confirm the row was NOT changed (verify via service-role connection)
      const rows = await sql`SELECT country_code FROM profiles WHERE user_id = ${userAId}`;
      expect(rows[0]!.country_code).toBe("IL");
    });

    // ── INSERT WITH CHECK isolation ────────────────────────────────────────────

    test("authenticated user cannot INSERT an interaction event for another user (RLS WITH CHECK on interaction_events_insert)", async () => {
      // The interaction_events INSERT policy: user_id = auth.uid() OR user_id IS NULL
      // Attempting to insert with user_id = userAId while authenticated as userBId must throw.
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userBId })}, true)`;
          return tx`INSERT INTO interaction_events (user_id, event_type) VALUES (${userAId}, 'title_view')`;
        }),
      ).rejects.toThrow(); // Postgres raises an error for WITH CHECK violation

      // Confirm no row was inserted
      const rows = await sql`SELECT user_id FROM interaction_events WHERE user_id = ${userAId}`;
      expect(rows).toHaveLength(0);
    });

    test("authenticated user CAN INSERT their own interaction event", async () => {
      await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userAId })}, true)`;
        await tx`INSERT INTO interaction_events (user_id, event_type) VALUES (${userAId}, 'title_view')`;
      });

      const rows = await sql`SELECT user_id FROM interaction_events WHERE user_id = ${userAId}`;
      expect(rows.length).toBeGreaterThanOrEqual(1);
    });
  },
);
