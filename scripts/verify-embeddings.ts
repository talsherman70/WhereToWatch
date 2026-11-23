/**
 * Verify embedding coverage and vector dimensions after generation.
 * No OpenAI API calls — reads only from DB.
 *
 * Usage: npx tsx --env-file .env.local scripts/verify-embeddings.ts
 */

import { isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "../src/lib/db";
import { titleEmbeddings, titles } from "../src/lib/db/schema";
import { MODEL_ID } from "../src/modules/search/embeddings";

async function main(): Promise<void> {
  const db = getDb();

  console.log("── Embedding coverage ───────────────────────────────────");

  // Total titles
  const [totalRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(titles);
  const totalTitles = totalRow?.count ?? 0;

  // Embedded (embedding IS NOT NULL)
  const [embeddedRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(titleEmbeddings)
    .where(isNotNull(titleEmbeddings.embedding));
  const embedded = embeddedRow?.count ?? 0;

  // Missing embedding (title has row but embedding is NULL)
  const [nullEmbeddingRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(titleEmbeddings)
    .where(isNull(titleEmbeddings.embedding));
  const nullEmbeddings = nullEmbeddingRow?.count ?? 0;

  // Titles with no row in title_embeddings at all
  const noRowResult = await db.execute<{ count: number }>(sql`
    SELECT count(*)::int AS count
    FROM titles t
    WHERE NOT EXISTS (
      SELECT 1 FROM title_embeddings te
      WHERE te.title_id = t.id AND te.model_id = ${MODEL_ID}
    )
  `);
  const noEmbeddingRow = (noRowResult[0] as { count: number } | undefined)?.count ?? 0;

  console.log(`Total titles:          ${totalTitles}`);
  console.log(`Embedded (non-null):   ${embedded}`);
  console.log(`Null embedding:        ${nullEmbeddings}`);
  console.log(`No row at all:         ${noEmbeddingRow}`);
  console.log(`Coverage:              ${((embedded / totalTitles) * 100).toFixed(1)}%`);

  // ── Vector dimensions ──────────────────────────────────────────────────────
  console.log("\n── Vector dimensions ────────────────────────────────────");
  const dimResult = await db.execute<{ dims: number }>(sql`
    SELECT vector_dims(embedding)::int AS dims
    FROM title_embeddings
    WHERE embedding IS NOT NULL
    LIMIT 1
  `);
  const dims = (dimResult[0] as { dims: number } | undefined)?.dims;
  console.log(`Embedding dimensions:  ${dims ?? "N/A"}`);
  console.log(`Expected:              512`);
  console.log(`Match:                 ${dims === 512 ? "✓ YES" : "✗ NO — MISMATCH"}`);

  // ── Model ID check ─────────────────────────────────────────────────────────
  console.log("\n── Model ID breakdown ────────────────────────────────────");
  const modelRows = await db.execute<{ model_id: string; count: number }>(sql`
    SELECT model_id, count(*)::int AS count
    FROM title_embeddings
    WHERE embedding IS NOT NULL
    GROUP BY model_id
    ORDER BY count DESC
  `);
  for (const row of modelRows as Array<{ model_id: string; count: number }>) {
    console.log(`  ${row.model_id}: ${row.count} embeddings`);
  }

  // ── Sample titles ──────────────────────────────────────────────────────────
  console.log("\n── Sample embedded titles (first 5) ─────────────────────");
  const sampleResult = await db.execute<{ canonical_title: string; type: string }>(sql`
    SELECT t.canonical_title, t.type
    FROM titles t
    JOIN title_embeddings te ON te.title_id = t.id
    WHERE te.model_id = ${MODEL_ID} AND te.embedding IS NOT NULL
    ORDER BY t.popularity DESC
    LIMIT 5
  `);
  for (const row of sampleResult as Array<{ canonical_title: string; type: string }>) {
    console.log(`  [${row.type}] ${row.canonical_title}`);
  }

  // ── Summary ────────────────────────────────────────────────────────────────
  console.log("\n────────────────────────────────────────────────────────");
  const issues: string[] = [];
  if (embedded < totalTitles * 0.98) {
    issues.push(`Coverage below 98% (${embedded}/${totalTitles})`);
  }
  if (dims !== 512) {
    issues.push(`Dimension mismatch: expected 512, got ${dims}`);
  }
  if (nullEmbeddings > 0) {
    issues.push(`${nullEmbeddings} rows with null embeddings`);
  }

  if (issues.length === 0) {
    console.log("✓ All checks passed — embeddings ready for semantic search.");
  } else {
    console.log("✗ Issues found:");
    for (const issue of issues) console.log(`  - ${issue}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
