/**
 * Check popularity distribution and HNSW index status.
 * Usage: npx tsx --env-file .env.local scripts/check-db-indexes.ts
 */
import { sql } from "drizzle-orm";
import { getDb } from "../src/lib/db/index.js";

async function main() {
const db = getDb();

const r1 = await db.execute<{ cnt: string }>(
  sql`SELECT COUNT(*) as cnt FROM titles WHERE popularity > 0`,
);
const r2 = await db.execute<{ cnt: string }>(
  sql`SELECT COUNT(*) as cnt FROM titles WHERE popularity IS NULL OR popularity = 0`,
);
const r3 = await db.execute<{ mx: number; avg: number }>(
  sql`SELECT MAX(popularity) as mx, ROUND(AVG(popularity)::numeric, 2) as avg FROM titles`,
);
const r4 = await db.execute<{ indexname: string; indexdef: string }>(
  sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'title_embeddings' ORDER BY indexname`,
);
const r5 = await db.execute<{ indexname: string; indexdef: string }>(
  sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'titles' ORDER BY indexname`,
);

console.log("── Popularity ──────────────────────────────────────");
console.log(
  "Titles with popularity > 0:",
  (r1 as Array<{ cnt: string }>)[0]?.cnt,
);
console.log(
  "Titles with popularity=0 or NULL:",
  (r2 as Array<{ cnt: string }>)[0]?.cnt,
);
console.log(
  "Max popularity:",
  (r3 as Array<{ mx: number; avg: number }>)[0]?.mx,
);
console.log(
  "Avg popularity:",
  (r3 as Array<{ mx: number; avg: number }>)[0]?.avg,
);

console.log("\n── Indexes on title_embeddings ─────────────────────");
for (const idx of r4 as Array<{ indexname: string; indexdef: string }>) {
  console.log(` ${idx.indexname}`);
  console.log(`   ${idx.indexdef}`);
}

console.log("\n── Indexes on titles ───────────────────────────────");
for (const idx of r5 as Array<{ indexname: string; indexdef: string }>) {
  console.log(` ${idx.indexname}`);
}

  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
