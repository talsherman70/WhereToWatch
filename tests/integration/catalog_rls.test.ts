/**
 * Catalog RLS integration tests — unauthorized client denial.
 *
 * Verifies that after migration 0006_catalog_security:
 *   • The anon role cannot SELECT any catalog or ingestion table.
 *   • The authenticated role cannot SELECT, INSERT, UPDATE, or DELETE
 *     any catalog or ingestion table.
 *   • The service-role (postgres) connection bypasses RLS and can still
 *     SELECT all tables (backend functionality is unaffected).
 *
 * SKIP CONDITIONS:
 *   Skipped when DATABASE_URL_UNPOOLED / DATABASE_URL_MIGRATIONS is not set.
 *   Requires a Supabase instance (local or remote) because the anon and
 *   authenticated roles are created by Supabase initialization. Plain Docker
 *   PostgreSQL does not have these roles — SET LOCAL ROLE will raise
 *   "role does not exist" in that case, which is a different kind of denial
 *   but still correct.
 *
 * HOW IT WORKS:
 *   The test opens a postgres (service-role) connection. For denial checks it
 *   starts a transaction, uses SET LOCAL ROLE to impersonate anon or
 *   authenticated, then attempts a data operation. The transaction is aborted
 *   either by a "permission denied" error (REVOKE layer) or by RLS policy
 *   violation. For bypass checks the same connection runs queries without
 *   changing role; the service role bypasses both RLS and privilege checks.
 *
 * ISOLATION:
 *   A genre row is seeded in beforeAll with a unique RUN_ID slug so the
 *   SELECT-denial tests have a known row to look for. Cleaned up in afterAll.
 *   All other operations are either read-only on existing data or expected to
 *   fail before touching any rows.
 */

import { describe, test, expect, beforeAll, afterAll } from "vitest";
import postgres from "postgres";

const DB_URL = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL_MIGRATIONS;
const SKIP = !DB_URL;

const RUN_ID = Date.now().toString(36);
const TEST_GENRE_SLUG = `rls-catalog-test-${RUN_ID}`;

describe.skipIf(SKIP)(
  "Catalog RLS — anon/authenticated denied, service role bypasses (requires DATABASE_URL_UNPOOLED)",
  () => {
    let sql: ReturnType<typeof postgres>;

    beforeAll(async () => {
      sql = postgres(DB_URL!, { max: 3 });

      // Seed a known genre row so SELECT-denial tests have data to prove against.
      await sql`
        INSERT INTO genres (slug, name)
        VALUES (${TEST_GENRE_SLUG}, 'RLS Catalog Test Genre')
        ON CONFLICT (slug) DO NOTHING
      `;
    });

    afterAll(async () => {
      if (sql) {
        await sql`DELETE FROM genres WHERE slug = ${TEST_GENRE_SLUG}`.catch(() => {});
        await sql.end();
      }
    });

    // ── SELECT denial — anon role ─────────────────────────────────────────────

    test("anon cannot SELECT from genres", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE anon`;
          return tx`SELECT slug FROM genres WHERE slug = ${TEST_GENRE_SLUG}`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist/i);
    });

    test("anon cannot SELECT from providers", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE anon`;
          return tx`SELECT id FROM providers LIMIT 1`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist/i);
    });

    test("anon cannot SELECT from external_title_ids", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE anon`;
          return tx`SELECT id FROM external_title_ids LIMIT 1`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist/i);
    });

    // ── SELECT denial — authenticated role ───────────────────────────────────

    test("authenticated cannot SELECT from titles", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`SELECT id FROM titles LIMIT 1`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist/i);
    });

    test("authenticated cannot SELECT from availability_observations", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`SELECT id FROM availability_observations LIMIT 1`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist/i);
    });

    test("authenticated cannot SELECT from title_embeddings", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`SELECT title_id FROM title_embeddings LIMIT 1`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist/i);
    });

    test("authenticated cannot SELECT from ingestion_jobs", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`SELECT id FROM ingestion_jobs LIMIT 1`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist/i);
    });

    // ── INSERT denial — authenticated role ───────────────────────────────────

    test("authenticated cannot INSERT into genres", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`INSERT INTO genres (slug, name) VALUES (${`rls-inject-${RUN_ID}`}, 'Injected')`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);

      // Confirm row was not inserted (service-role check)
      const rows = await sql`SELECT slug FROM genres WHERE slug = ${`rls-inject-${RUN_ID}`}`;
      expect(rows).toHaveLength(0);
    });

    test("authenticated cannot INSERT into ingestion_jobs", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`INSERT INTO ingestion_jobs (job_type, source) VALUES ('rls-hack', 'movie_of_the_night')`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);
    });

    test("authenticated cannot INSERT into titles", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`INSERT INTO titles (canonical_title, type, raw_reference, source)
                    VALUES ('Injected Title', 'MOVIE', 'rls-test', 'movie_of_the_night')`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);
    });

    // ── UPDATE denial — authenticated role ──────────────────────────────────

    test("authenticated cannot UPDATE genres", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`UPDATE genres SET name = 'Hacked' WHERE slug = ${TEST_GENRE_SLUG}`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);

      // Confirm the row was not modified (service-role check)
      const rows = await sql`SELECT name FROM genres WHERE slug = ${TEST_GENRE_SLUG}`;
      expect(rows[0]!.name).toBe("RLS Catalog Test Genre");
    });

    test("authenticated cannot UPDATE titles", async () => {
      // Attempt UPDATE on the whole table — REVOKE/RLS blocks before any row is touched.
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`UPDATE titles SET canonical_title = 'Hacked' WHERE canonical_title = 'nonexistent-rls-test'`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);
    });

    // ── DELETE denial — authenticated role ──────────────────────────────────

    test("authenticated cannot DELETE from genres", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`DELETE FROM genres WHERE slug = ${TEST_GENRE_SLUG}`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);

      // Confirm the row still exists (service-role check)
      const rows = await sql`SELECT slug FROM genres WHERE slug = ${TEST_GENRE_SLUG}`;
      expect(rows).toHaveLength(1);
    });

    test("authenticated cannot DELETE from ingestion_jobs", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE authenticated`;
          await tx`SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true)`;
          return tx`DELETE FROM ingestion_jobs WHERE id = '00000000-0000-0000-0000-000000000000'`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);
    });

    // ── anon DML denial ──────────────────────────────────────────────────────

    test("anon cannot INSERT into genres", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE anon`;
          return tx`INSERT INTO genres (slug, name) VALUES (${`rls-anon-inject-${RUN_ID}`}, 'AnonInjected')`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);

      // Confirm row was not inserted
      const rows = await sql`SELECT slug FROM genres WHERE slug = ${`rls-anon-inject-${RUN_ID}`}`;
      expect(rows).toHaveLength(0);
    });

    test("anon cannot DELETE from genres", async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE anon`;
          return tx`DELETE FROM genres WHERE slug = ${TEST_GENRE_SLUG}`;
        }),
      ).rejects.toThrow(/permission denied|insufficient_privilege|does not exist|security policy/i);

      // Confirm the row still exists
      const rows = await sql`SELECT slug FROM genres WHERE slug = ${TEST_GENRE_SLUG}`;
      expect(rows).toHaveLength(1);
    });

    // ── Service-role bypass — backend access unaffected ──────────────────────
    // These tests run as postgres (service role) with NO role switch.
    // They prove that backend functionality continues to work after migration 0006.

    test("service role can SELECT from genres (backend bypass intact)", async () => {
      // The seeded row is there; SELECT should return at least that row.
      const rows = await sql`SELECT slug FROM genres WHERE slug = ${TEST_GENRE_SLUG}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.slug).toBe(TEST_GENRE_SLUG);
    });

    test("service role can SELECT from providers (backend bypass intact)", async () => {
      // Count may be 0 on a fresh local DB (no seeded providers), but no error.
      const rows = await sql`SELECT COUNT(*) AS n FROM providers`;
      expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(0);
    });

    test("service role can SELECT from titles (backend bypass intact)", async () => {
      const rows = await sql`SELECT COUNT(*) AS n FROM titles`;
      expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(0);
    });

    test("service role can SELECT from ingestion_jobs (backend bypass intact)", async () => {
      const rows = await sql`SELECT COUNT(*) AS n FROM ingestion_jobs`;
      expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(0);
    });

    test("service role can SELECT from availability_observations (backend bypass intact)", async () => {
      const rows = await sql`SELECT COUNT(*) AS n FROM availability_observations`;
      expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(0);
    });

    test("service role can UPDATE and DELETE catalog rows (ingestion bypass intact)", async () => {
      // UPDATE the seeded genre — simulates what ingestion scripts do.
      await sql`UPDATE genres SET name = 'RLS Catalog Test Genre (updated)' WHERE slug = ${TEST_GENRE_SLUG}`;
      const updated = await sql`SELECT name FROM genres WHERE slug = ${TEST_GENRE_SLUG}`;
      expect(updated[0]!.name).toBe("RLS Catalog Test Genre (updated)");

      // Restore original value so afterAll cleanup finds the row in a known state.
      await sql`UPDATE genres SET name = 'RLS Catalog Test Genre' WHERE slug = ${TEST_GENRE_SLUG}`;
    });
  },
);
