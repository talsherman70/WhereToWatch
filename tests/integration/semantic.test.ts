/**
 * Semantic retrieval integration test.
 *
 * Seeds all required fixtures (provider, title, availability, embedding) into
 * the local DB, then mocks generateQueryEmbedding to return the same vector.
 * Verifies that:
 *   1. hybridSearch finds the seeded title via semantic path
 *      (searchMode:"SEMANTIC", degraded:false)
 *   2. lexical-only search (forceLexical:true) does NOT find the same title
 *      because HYBTEST-ZXQWV-NOMATCH never matches ILIKE '%<query>%'
 *
 * This distinction proves the semantic path contributes unique results beyond
 * what lexical retrieval alone would return.
 *
 * SKIP CONDITIONS:
 *   DATABASE_URL_UNPOOLED / DATABASE_URL_MIGRATIONS not set.
 *   No external API credentials are required.
 *
 * Run locally with:
 *   DATABASE_URL_UNPOOLED=<connection-string> npx vitest run tests/integration/semantic.test.ts
 *
 * MOCK STRATEGY:
 *   vi.mock() is hoisted before imports by Vitest's transform. The factory
 *   re-exports MODEL_ID and EMBEDDING_DIMENSIONS as constants (required by
 *   fetchSemanticCandidates in hybrid.ts). generateQueryEmbedding is replaced
 *   with a vi.fn() whose return value is set in beforeAll.
 *
 * ISOLATION:
 *   beforeAll creates all fixtures needed (provider if absent, title,
 *   availability_observation, title_embedding). afterAll deletes only the rows
 *   this test created — existing catalog data is never touched.
 *
 *   Deletion order:
 *     1. titles row (cascades to availability_observations + title_embeddings)
 *     2. providers row — only if this test inserted it
 *   availability_observations.provider_id uses ON DELETE RESTRICT, so the
 *   title cascade must complete before the provider row is removed.
 */

import { describe, test, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "crypto";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../../src/lib/db/schema";
import type { Db } from "../../src/lib/db";
import { hybridSearch } from "../../src/modules/search/hybrid";
import { generateQueryEmbedding } from "../../src/modules/search/embeddings";

// ── Module mock (hoisted before all imports) ──────────────────────────────────
//
// vi.mock() is statically hoisted to the top of the compiled output by Vitest's
// transform. The factory is evaluated before any import runs, so all callers of
// the embeddings module — including hybrid.ts — receive this mock.
//
// MODEL_ID and EMBEDDING_DIMENSIONS must be re-exported from the factory because
// hybrid.ts imports them as named exports from the same module. Omitting them
// would cause MODEL_ID to be undefined inside fetchSemanticCandidates.
vi.mock("../../src/modules/search/embeddings", () => ({
  generateQueryEmbedding: vi.fn(),
  MODEL_ID: "text-embedding-3-small-512",
  EMBEDDING_DIMENSIONS: 512,
}));

// ── Constants ─────────────────────────────────────────────────────────────────

const DB_URL = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL_MIGRATIONS;
const SKIP = !DB_URL;

/**
 * 512-dim unit vector aligned with the first dimension.
 *
 * Both the seeded title_embedding row and the mocked query embedding use this
 * vector. cosine similarity = (1·1 + 0·0 + … + 0·0) / (‖u‖·‖v‖) = 1.0, so
 * the seeded title is always ranked first by pgvector ANN search.
 */
const SEED_EMBEDDING = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1.0 : 0.0));

/**
 * Canonical title that cannot match lexical search.
 *
 * Lexical search uses ILIKE '%<query>%' on canonical_title / original_title.
 * This string contains no substring present in any real natural-language query,
 * guaranteeing it never appears in lexical-only results.
 */
const SEED_TITLE = "HYBTEST-ZXQWV-NOMATCH";

// Slug used for the fixture provider — unique enough to avoid production collisions.
const FIXTURE_PROVIDER_SLUG = "hybtest-fixture-provider";

// ── Test suite ────────────────────────────────────────────────────────────────

describe.skipIf(SKIP)(
  "hybridSearch — deterministic semantic retrieval (requires DATABASE_URL_UNPOOLED)",
  () => {
    let pgClient: ReturnType<typeof postgres>;
    let db: Db;
    let seededTitleId: string;
    let seededProviderId: string;
    let providerCreatedByTest = false;
    let originalApiKey: string | undefined;

    beforeAll(async () => {
      pgClient = postgres(DB_URL!, { max: 3 });
      db = drizzle(pgClient, { schema }) as Db;

      // Configure the mock to return the seed embedding for every query.
      // This runs after vi.mock() has already replaced the module, so it
      // updates the mock function registered in the module registry.
      vi.mocked(generateQueryEmbedding).mockResolvedValue(SEED_EMBEDDING);

      // ── Router guard: OPENAI_API_KEY ──────────────────────────────────────
      //
      // detectQueryRoute() (router.ts:129) returns "LEXICAL" immediately when
      // OPENAI_API_KEY is not set — this is the FR-025 production safeguard.
      // Without it the HYBRID branch in hybridSearch is never entered, so the
      // mock is never called and searchMode stays "LEXICAL".
      //
      // Set a placeholder key so the router classifies the natural-language
      // query as HYBRID. generateQueryEmbedding is fully mocked, so no real
      // OpenAI call is made regardless of what this value contains.
      //
      // We only override when the key is absent; a real key present in the
      // environment is kept as-is (and still intercepted by the mock).
      originalApiKey = process.env.OPENAI_API_KEY;
      if (!process.env.OPENAI_API_KEY) {
        process.env.OPENAI_API_KEY = "test-placeholder-semantic-integration";
      }

      // ── Provider: use existing or create fixture ─────────────────────────
      //
      // Prefer a real provider (Netflix) so the test exercises the production
      // eligibility path. Fall back to creating a minimal fixture provider so
      // the test never depends on pre-existing catalog data.
      const [existingProvider] = await pgClient<[{ id: string }?]>`
        SELECT id FROM providers
        WHERE active = true
        ORDER BY (slug = 'netflix') DESC
        LIMIT 1
      `;

      if (existingProvider) {
        seededProviderId = existingProvider.id;
      } else {
        // No providers in DB — insert a minimal fixture.
        // ON CONFLICT DO NOTHING makes this re-entrant if a previous test run
        // left the fixture behind (e.g. afterAll was interrupted).
        const newProviderId = randomUUID();
        await pgClient`
          INSERT INTO providers (id, slug, display_name, active)
          VALUES (
            ${newProviderId},
            ${FIXTURE_PROVIDER_SLUG},
            'HybTest Fixture Provider',
            true
          )
          ON CONFLICT (slug) DO NOTHING
        `;

        // Re-query to handle the ON CONFLICT case (another run's row may have won)
        const [created] = await pgClient<[{ id: string }]>`
          SELECT id FROM providers WHERE slug = ${FIXTURE_PROVIDER_SLUG}
        `;
        seededProviderId = created.id;
        // Only delete this provider in afterAll if we were the one who created it.
        // We detect "we created it" by checking whether the id matches what we tried to insert.
        providerCreatedByTest = created.id === newProviderId;
      }

      // ── Title ─────────────────────────────────────────────────────────────
      seededTitleId = randomUUID();
      await pgClient`
        INSERT INTO titles (
          id, type, canonical_title, metadata_source, popularity
        ) VALUES (
          ${seededTitleId},
          'MOVIE',
          ${SEED_TITLE},
          'movie_of_the_night',
          0
        )
      `;

      // ── Availability observation ──────────────────────────────────────────
      // SUBSCRIPTION + VERIFIED + IL makes this title eligible for hybridSearch.
      // rawReference is NOT NULL per schema constraint — 'test-fixture' is used.
      await pgClient`
        INSERT INTO availability_observations (
          id, title_id, provider_id, country_code,
          offer_type, scope, status, source,
          checked_at, raw_reference
        ) VALUES (
          ${randomUUID()},
          ${seededTitleId},
          ${seededProviderId},
          'IL',
          'SUBSCRIPTION',
          'TITLE',
          'VERIFIED',
          'movie_of_the_night',
          now(),
          'test-fixture'
        )
      `;

      // ── Title embedding ───────────────────────────────────────────────────
      // The vector string is passed as a bound parameter (OID 1043, varchar)
      // and cast to vector server-side. This avoids the drizzle-orm serializer
      // mutation that would corrupt JSONB parameters on the shared pgClient.
      const vectorString = `[${SEED_EMBEDDING.join(",")}]`;
      await pgClient`
        INSERT INTO title_embeddings (
          title_id, model_id, content_hash, embedding, updated_at
        ) VALUES (
          ${seededTitleId},
          ${"text-embedding-3-small-512"},
          ${"test-fixture-hash"},
          ${vectorString}::vector,
          now()
        )
      `;
    });

    afterAll(async () => {
      // Step 1: delete the title — cascades to availability_observations and
      // title_embeddings via ON DELETE CASCADE, satisfying the RESTRICT FK on
      // providers before we attempt to remove the provider row.
      if (seededTitleId) {
        await pgClient`
          DELETE FROM titles WHERE id = ${seededTitleId}
        `.catch(() => {/* ignore if already gone */});
      }

      // Step 2: delete the fixture provider only if this test created it.
      // Real providers (Netflix, etc.) are never deleted.
      if (providerCreatedByTest && seededProviderId) {
        await pgClient`
          DELETE FROM providers WHERE id = ${seededProviderId}
        `.catch(() => {/* ignore */});
      }

      await pgClient.end();

      // Restore OPENAI_API_KEY to its original state so other test suites in
      // the same process are not affected by this test's placeholder value.
      if (originalApiKey === undefined) {
        delete process.env.OPENAI_API_KEY;
      } else {
        process.env.OPENAI_API_KEY = originalApiKey;
      }
    });

    test(
      "hybrid search finds seed title via semantic path (SEMANTIC mode, degraded:false)",
      async () => {
        const result = await hybridSearch(db, {
          query: "psychological thrillers with unexpected endings",
          providerIds: [seededProviderId],
          countryCode: "IL",
          limit: 50,
          // forceLexical not set — semantic path is attempted
        });

        // generateQueryEmbedding mock returns SEED_EMBEDDING → embedding call
        // succeeds → degraded stays false → searchMode is SEMANTIC
        expect(result.searchMode).toBe("SEMANTIC");
        expect(result.degraded).toBe(false);
        expect(Array.isArray(result.items)).toBe(true);

        // The seed title's embedding has cosine similarity 1.0 to the query
        // embedding → it appears in semantic candidates → it appears in results
        const returnedIds = result.items.map((i) => i.id);
        expect(returnedIds).toContain(seededTitleId);
      },
    );

    test(
      "lexical-only search does NOT find seed title (LEXICAL mode, degraded:false)",
      async () => {
        const result = await hybridSearch(db, {
          query: "psychological thrillers with unexpected endings",
          providerIds: [seededProviderId],
          countryCode: "IL",
          limit: 50,
          forceLexical: true,
        });

        // forceLexical bypasses generateQueryEmbedding entirely → LEXICAL mode,
        // not a service failure → degraded:false
        expect(result.searchMode).toBe("LEXICAL");
        expect(result.degraded).toBe(false);

        // HYBTEST-ZXQWV-NOMATCH does not match ILIKE '%psychological thrillers%'
        // → seed title must NOT appear in lexical-only results
        const returnedIds = result.items.map((i) => i.id);
        expect(returnedIds).not.toContain(seededTitleId);
      },
    );
  },
);
