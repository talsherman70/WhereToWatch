/**
 * Batch embedding generation script for all catalog titles (M4).
 *
 * Generates OpenAI text-embedding-3-small (512 dim) embeddings for titles
 * that are missing or have an outdated content hash.
 *
 * Usage:
 *   npx tsx --env-file .env.local scripts/generate-embeddings.ts [--dry-run]
 *
 * Flags:
 *   --dry-run   Show what would be embedded without making API calls.
 *
 * Requirements:
 *   OPENAI_TERMS_ACCEPTED=true  Must be set after reviewing pricing.
 *   OPENAI_API_KEY              OpenAI API key.
 *
 * Cost estimate (ESTIMATE — verify at https://openai.com/api/pricing):
 *   7,788 titles × ~200 tokens avg ≈ 1.56M tokens ≈ $0.03 one-time
 */

import { eq, sql } from "drizzle-orm";
import { getDb } from "../src/lib/db";
import { genres, titleGenres, titleEmbeddings, titles } from "../src/lib/db/schema";
import {
  buildEmbeddingDocument,
  computeContentHash,
  generateEmbeddingBatch,
  getEmbeddingUsageStats,
  MODEL_ID,
  type TitleEmbeddingInput,
} from "../src/modules/search/embeddings";

const BATCH_SIZE = 100; // titles per OpenAI API call
const BATCH_DELAY_MS = 500; // ms between API calls (rate limit buffer)
const DRY_RUN = process.argv.includes("--dry-run");

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── Pricing disclaimer ──────────────────────────────────────────────────────

function printPricingDisclaimer(): void {
  console.log("─────────────────────────────────────────────────────────");
  console.log("OpenAI Embedding Generation — Pricing Notice");
  console.log("─────────────────────────────────────────────────────────");
  console.log("Model: text-embedding-3-small (512 dimensions)");
  console.log("Estimated cost: ~$0.02 per 1M tokens (ESTIMATE — not guaranteed)");
  console.log("Verify current pricing at: https://openai.com/api/pricing");
  console.log("");
  console.log("For 7,788 titles × ~200 tokens: estimated ~$0.03 one-time");
  console.log("");
  if (DRY_RUN) {
    console.log("DRY RUN mode — no API calls will be made.");
  } else if (process.env.OPENAI_TERMS_ACCEPTED !== "true") {
    console.error(
      "ERROR: Set OPENAI_TERMS_ACCEPTED=true in .env.local after reviewing pricing.",
    );
    process.exit(1);
  } else {
    console.log("OPENAI_TERMS_ACCEPTED=true — proceeding with API calls.");
  }
  console.log("─────────────────────────────────────────────────────────");
  console.log("");
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  printPricingDisclaimer();

  const db = getDb();

  // 1. Load all titles with their genres
  console.log("Fetching all titles...");
  const allTitles = await db
    .select({
      id: titles.id,
      canonicalTitle: titles.canonicalTitle,
      originalTitle: titles.originalTitle,
      type: titles.type,
      releaseYear: titles.releaseYear,
      firstAirYear: titles.firstAirYear,
      synopsis: titles.synopsis,
    })
    .from(titles)
    .orderBy(titles.id);

  console.log(`Found ${allTitles.length} titles.`);

  // 2. Load all genres in one batch
  const genreRows = await db
    .select({ titleId: titleGenres.titleId, genreName: genres.name })
    .from(titleGenres)
    .innerJoin(genres, eq(genres.id, titleGenres.genreId));

  const genresByTitle = new Map<string, string[]>();
  for (const g of genreRows) {
    const arr = genresByTitle.get(g.titleId) ?? [];
    arr.push(g.genreName);
    genresByTitle.set(g.titleId, arr);
  }

  // 3. Load existing embeddings (hash only — not the vector itself)
  const existingHashes = await db
    .select({
      titleId: titleEmbeddings.titleId,
      contentHash: titleEmbeddings.contentHash,
    })
    .from(titleEmbeddings)
    .where(eq(titleEmbeddings.modelId, MODEL_ID));

  const hashByTitleId = new Map(existingHashes.map((r) => [r.titleId, r.contentHash]));

  // 4. Determine which titles need embedding
  const needsEmbedding: Array<{ title: typeof allTitles[0]; input: TitleEmbeddingInput }> = [];
  let alreadyUpToDate = 0;

  for (const title of allTitles) {
    const titleGenreNames = genresByTitle.get(title.id) ?? [];
    const input: TitleEmbeddingInput = {
      canonicalTitle: title.canonicalTitle,
      originalTitle: title.originalTitle,
      type: title.type,
      releaseYear: title.releaseYear,
      firstAirYear: title.firstAirYear,
      synopsis: title.synopsis,
      genres: titleGenreNames,
    };
    const newHash = computeContentHash(input);
    const existingHash = hashByTitleId.get(title.id);

    if (existingHash === newHash) {
      alreadyUpToDate++;
    } else {
      needsEmbedding.push({ title, input });
    }
  }

  console.log(`Already up-to-date: ${alreadyUpToDate}`);
  console.log(`Needs embedding: ${needsEmbedding.length}`);

  if (needsEmbedding.length === 0) {
    console.log("Nothing to do. All embeddings are current.");
    return;
  }

  // Rough cost estimate (ESTIMATE — not accurate)
  const estimatedTokens = needsEmbedding.reduce((sum, { input }) => {
    const doc = buildEmbeddingDocument(input);
    return sum + Math.ceil(doc.length / 4);
  }, 0);
  console.log(
    `Estimated tokens: ~${estimatedTokens.toLocaleString()} ` +
      `(~$${((estimatedTokens / 1_000_000) * 0.02).toFixed(4)} — ESTIMATE)`,
  );
  console.log("");

  if (DRY_RUN) {
    console.log("DRY RUN: would embed the following titles (first 5):");
    for (const { input } of needsEmbedding.slice(0, 5)) {
      console.log(`  "${input.canonicalTitle}" [${input.type}]`);
    }
    if (needsEmbedding.length > 5) {
      console.log(`  ... and ${needsEmbedding.length - 5} more`);
    }
    return;
  }

  // 5. Process in batches
  let embedded = 0;
  let failed = 0;

  for (let i = 0; i < needsEmbedding.length; i += BATCH_SIZE) {
    const batch = needsEmbedding.slice(i, i + BATCH_SIZE);
    const documents = batch.map(({ input }) => buildEmbeddingDocument(input));

    try {
      const vectors = await generateEmbeddingBatch(documents);

      // Upsert each embedding
      for (let j = 0; j < batch.length; j++) {
        const { title, input } = batch[j]!;
        const vector = vectors[j];
        if (!vector) {
          failed++;
          console.error(`  FAILED: no vector returned for "${input.canonicalTitle}"`);
          continue;
        }

        const hash = computeContentHash(input);
        const vectorLiteral = `[${vector.join(",")}]`;

        await db.execute(sql`
          INSERT INTO title_embeddings (title_id, model_id, content_hash, embedding, updated_at)
          VALUES (
            ${title.id},
            ${MODEL_ID},
            ${hash},
            ${vectorLiteral}::vector,
            now()
          )
          ON CONFLICT (title_id, model_id) DO UPDATE
            SET content_hash = excluded.content_hash,
                embedding    = excluded.embedding,
                updated_at   = now()
        `);
        embedded++;
      }

      const pct = Math.round(((i + batch.length) / needsEmbedding.length) * 100);
      const stats = getEmbeddingUsageStats();
      console.log(
        `Progress: ${i + batch.length}/${needsEmbedding.length} (${pct}%) ` +
          `| tokens used: ~${stats.tokensUsed.toLocaleString()} ` +
          `| estimated cost: ~$${stats.estimatedCostUsd.toFixed(4)}`,
      );

      if (i + BATCH_SIZE < needsEmbedding.length) {
        await sleep(BATCH_DELAY_MS);
      }
    } catch (err) {
      console.error(`Batch ${Math.floor(i / BATCH_SIZE) + 1} failed:`, err);
      failed += batch.length;
      // Continue with next batch
    }
  }

  // 6. Final report
  console.log("");
  console.log("─── Embedding generation complete ───────────────────────");
  const finalStats = getEmbeddingUsageStats();
  console.log(`Embedded:        ${embedded}`);
  console.log(`Failed:          ${failed}`);
  console.log(`Already current: ${alreadyUpToDate}`);
  console.log(`Tokens used:     ~${finalStats.tokensUsed.toLocaleString()} (ESTIMATE)`);
  console.log(`Estimated cost:  ~$${finalStats.estimatedCostUsd.toFixed(4)} (ESTIMATE)`);
  console.log("");
  console.log("IMPORTANT: Verify actual costs in your OpenAI dashboard.");
  console.log("─────────────────────────────────────────────────────────");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
