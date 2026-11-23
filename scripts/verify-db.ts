/**
 * Live database verification script.
 * Checks embedding coverage, vector dimensions, title counts, and IL subscription availability.
 *
 * Usage: npx tsx --env-file .env.local scripts/verify-db.ts
 */

import { sql } from "drizzle-orm";
import { getDb } from "../src/lib/db/index.js";

async function main(): Promise<void> {
  const db = getDb();

  console.log("═══════════════════════════════════════════════════════");
  console.log("  WhereToWatch — Live DB Verification");
  console.log("═══════════════════════════════════════════════════════");

  // ── 1. Count title_embeddings with non-null embeddings ──────────────────
  console.log("\n── 1. Embeddings with non-null vectors ─────────────────");
  const embeddingCountResult = await db.execute<{ total: string }>(sql`
    SELECT COUNT(*) as total FROM title_embeddings WHERE embedding IS NOT NULL
  `);
  const embeddingCount = (embeddingCountResult as Array<{ total: string }>)[0];
  console.log(`Total title_embeddings (embedding IS NOT NULL): ${embeddingCount?.total ?? "N/A"}`);

  // ── 2. Vector dimensions ─────────────────────────────────────────────────
  console.log("\n── 2. Vector dimensions ────────────────────────────────");
  const dimResult = await db.execute<{ dims: string }>(sql`
    SELECT vector_dims(embedding) as dims FROM title_embeddings WHERE embedding IS NOT NULL LIMIT 1
  `);
  const dimRow = (dimResult as Array<{ dims: string }>)[0];
  console.log(`Embedding dimensions: ${dimRow?.dims ?? "N/A"} (expected: 512)`);

  // ── 3. Total titles ───────────────────────────────────────────────────────
  console.log("\n── 3. Total titles ──────────────────────────────────────");
  const titlesCountResult = await db.execute<{ total: string }>(sql`
    SELECT COUNT(*) as total FROM titles
  `);
  const titlesCount = (titlesCountResult as Array<{ total: string }>)[0];
  console.log(`Total titles: ${titlesCount?.total ?? "N/A"}`);

  // ── 4. IL subscription-eligible titles ───────────────────────────────────
  console.log("\n── 4. IL subscription-eligible titles ───────────────────");
  const ilSubResult = await db.execute<{ il_subscription_titles: string }>(sql`
    SELECT COUNT(DISTINCT title_id) as il_subscription_titles
    FROM availability_observations
    WHERE country_code = 'IL'
      AND offer_type = 'SUBSCRIPTION'
      AND status IN ('VERIFIED', 'STALE')
  `);
  const ilSubRow = (ilSubResult as Array<{ il_subscription_titles: string }>)[0];
  console.log(`Distinct IL subscription titles (VERIFIED+STALE): ${ilSubRow?.il_subscription_titles ?? "N/A"}`);

  // ── 5. Sample 3 titles with embeddings ───────────────────────────────────
  console.log("\n── 5. Sample titles with embeddings (top 3 by popularity) ──");
  const sampleResult = await db.execute<{ canonical_title: string; type: string }>(sql`
    SELECT t.canonical_title, t.type
    FROM title_embeddings te
    JOIN titles t ON t.id = te.title_id
    WHERE te.embedding IS NOT NULL
    ORDER BY t.popularity DESC
    LIMIT 3
  `);
  const samples = sampleResult as Array<{ canonical_title: string; type: string }>;
  if (samples.length === 0) {
    console.log("  (no results)");
  } else {
    samples.forEach((row, i) => {
      console.log(`  ${i + 1}. [${row.type}] ${row.canonical_title}`);
    });
  }

  console.log("\n═══════════════════════════════════════════════════════");
  console.log("  Verification complete.");
  console.log("═══════════════════════════════════════════════════════");

  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
