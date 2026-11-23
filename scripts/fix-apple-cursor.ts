/**
 * One-time fix: redirect the failed Apple TV+ ingestion job to skip movies
 * and start the SERIES phase from the beginning.
 *
 * Background: The Apple TV+ movie enumeration consumed 310 requests against
 * the full iTunes Store catalog (~1,000+ pages) with <2% subscription density.
 * Decision: skip Apple movie enumeration; ingest Apple TV+ series only.
 *
 * This script updates the existing FAILED apple job's cursor to
 * {"phase":"SERIES","pageCursor":null} and resets status to PENDING so the
 * worker will skip the MOVIE phase entirely on the next run.
 *
 * Run once before resuming ingestion:
 *   npx tsx --env-file .env.local scripts/fix-apple-cursor.ts
 */
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { ingestionJobs } from "../src/lib/db/schema";

const APPLE_IDEMPOTENCY_KEY = "initial_ingest_v1_apple_2026-11";
const SERIES_START_CURSOR = JSON.stringify({ phase: "SERIES", pageCursor: null });

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL not set");

  const client = postgres(url, { prepare: false, max: 1 });
  const db = drizzle(client);

  // 1. Read current state
  const existing = await db
    .select()
    .from(ingestionJobs)
    .where(eq(ingestionJobs.idempotencyKey, APPLE_IDEMPOTENCY_KEY))
    .limit(1);

  if (!existing[0]) {
    console.log(`No job found with key "${APPLE_IDEMPOTENCY_KEY}" — nothing to fix.`);
    await client.end();
    return;
  }

  const job = existing[0];
  console.log("Current Apple job state:");
  console.log(`  id:     ${job.id}`);
  console.log(`  status: ${job.status}`);
  console.log(`  cursor: ${job.cursor ?? "null"}`);
  console.log(`  disc=${job.discoveredCount} ingested=${job.ingestedCount} skipped=${job.skippedCount} failed=${job.failedCount}`);

  if (job.status === "COMPLETED") {
    console.log("\nJob is already COMPLETED — no action needed.");
    await client.end();
    return;
  }

  if (job.status === "RUNNING") {
    console.log("\n⚠  Job is currently RUNNING. Stop the ingestion worker first.");
    await client.end();
    process.exit(1);
  }

  // 2. Apply fix
  await db
    .update(ingestionJobs)
    .set({
      status: "PENDING",
      cursor: SERIES_START_CURSOR,
      updatedAt: new Date(),
    })
    .where(eq(ingestionJobs.id, job.id));

  console.log("\nFixed:");
  console.log(`  status: ${job.status} → PENDING`);
  console.log(`  cursor: ${job.cursor ?? "null"} → ${SERIES_START_CURSOR}`);
  console.log("\nApple TV+ movie enumeration will be skipped on next ingestion run.");
  console.log("Apple TV+ series ingestion will start from the beginning.");

  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
