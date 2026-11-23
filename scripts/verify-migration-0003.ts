/**
 * Verify migration 0003_personalization_security.sql was applied correctly.
 *
 * Checks (without exposing credentials):
 *   1. RLS is enabled on all 6 user-scoped tables
 *   2. All 8 expected RLS policies exist
 *   3. tracking_consent column exists with DEFAULT false
 *   4. All 5 performance indexes were created
 *
 * Usage: npx tsx --env-file .env.local scripts/verify-migration-0003.ts
 */

import { getDb } from "../src/lib/db";
import { sql } from "drizzle-orm";

interface Check {
  name: string;
  passed: boolean;
  detail?: string;
}

async function main(): Promise<void> {
  const db = getDb();
  const checks: Check[] = [];

  // ── 1. RLS enabled ─────────────────────────────────────────────────────────
  const rlsTables = [
    "profiles",
    "user_subscriptions",
    "user_preferences",
    "user_title_states",
    "user_ratings",
    "interaction_events",
  ];

  for (const tableName of rlsTables) {
    const rows = await db.execute<{ relrowsecurity: boolean }>(sql`
      SELECT relrowsecurity FROM pg_class WHERE relname = ${tableName} AND relkind = 'r'
    `);
    const enabled =
      (rows[0] as { relrowsecurity: boolean } | undefined)?.relrowsecurity ?? false;
    checks.push({ name: `RLS enabled: ${tableName}`, passed: enabled });
  }

  // ── 2. RLS policies ────────────────────────────────────────────────────────
  const expectedPolicies: Array<{ table: string; policy: string }> = [
    { table: "profiles", policy: "profiles_select_own" },
    { table: "profiles", policy: "profiles_update_own" },
    { table: "user_subscriptions", policy: "user_subs_own" },
    { table: "user_preferences", policy: "user_prefs_own" },
    { table: "user_title_states", policy: "user_title_states_own" },
    { table: "user_ratings", policy: "user_ratings_own" },
    { table: "interaction_events", policy: "interaction_events_insert" },
    { table: "interaction_events", policy: "interaction_events_select_own" },
  ];

  for (const { table, policy } of expectedPolicies) {
    const rows = await db.execute<{ count: number }>(sql`
      SELECT count(*)::int AS count FROM pg_policies
      WHERE tablename = ${table} AND policyname = ${policy}
    `);
    const count = (rows[0] as { count: number } | undefined)?.count ?? 0;
    checks.push({ name: `Policy "${policy}" on ${table}`, passed: count > 0 });
  }

  // ── 3. tracking_consent column ─────────────────────────────────────────────
  const colRows = await db.execute<{ count: number }>(sql`
    SELECT count(*)::int AS count
    FROM information_schema.columns
    WHERE table_name = 'profiles' AND column_name = 'tracking_consent'
  `);
  const colExists = ((colRows[0] as { count: number } | undefined)?.count ?? 0) > 0;
  checks.push({ name: "tracking_consent column exists on profiles", passed: colExists });

  if (colExists) {
    // Postgres stores boolean DEFAULT false as the string 'false'
    const defRows = await db.execute<{ column_default: string | null }>(sql`
      SELECT column_default FROM information_schema.columns
      WHERE table_name = 'profiles' AND column_name = 'tracking_consent'
    `);
    const def =
      (defRows[0] as { column_default: string | null } | undefined)?.column_default ?? "";
    checks.push({
      name: "tracking_consent defaults to false",
      passed: def === "false",
      detail: `actual default: ${def || "(none)"}`,
    });
  }

  // tracking_consent_updated_at column
  const updColRows = await db.execute<{ count: number }>(sql`
    SELECT count(*)::int AS count
    FROM information_schema.columns
    WHERE table_name = 'profiles' AND column_name = 'tracking_consent_updated_at'
  `);
  const updColExists = ((updColRows[0] as { count: number } | undefined)?.count ?? 0) > 0;
  checks.push({ name: "tracking_consent_updated_at column exists", passed: updColExists });

  // ── 4. Performance indexes ──────────────────────────────────────────────────
  const expectedIndexes = [
    "idx_user_title_states_watchlisted",
    "idx_user_title_states_watched",
    "idx_user_title_states_hidden",
    "idx_user_ratings_user_stars",
    "idx_interaction_events_user_type",
  ];

  for (const indexName of expectedIndexes) {
    const rows = await db.execute<{ count: number }>(sql`
      SELECT count(*)::int AS count FROM pg_indexes WHERE indexname = ${indexName}
    `);
    const count = (rows[0] as { count: number } | undefined)?.count ?? 0;
    checks.push({ name: `Index: ${indexName}`, passed: count > 0 });
  }

  // ── Report ─────────────────────────────────────────────────────────────────
  console.log("── Migration 0003 Verification ──────────────────────────────────");
  let failures = 0;
  for (const check of checks) {
    const icon = check.passed ? "✓" : "✗";
    const detail = check.detail ? ` (${check.detail})` : "";
    console.log(`  ${icon} ${check.name}${detail}`);
    if (!check.passed) failures++;
  }
  console.log("─────────────────────────────────────────────────────────────────");

  if (failures === 0) {
    console.log(
      "✓ All checks passed. Migration 0003 applied correctly.\n" +
        "  Note: service_role connection bypasses RLS — policies protect direct client queries.\n" +
        "  Application-layer authorization (WHERE user_id = $userId) is the primary enforcement.",
    );
  } else {
    console.log(`✗ ${failures} check(s) failed. Apply migration 0003 and re-run.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
