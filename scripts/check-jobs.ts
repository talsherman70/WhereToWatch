import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { ingestionJobs } from "../src/lib/db/schema";
import { desc } from "drizzle-orm";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL not set");

  const client = postgres(url, { prepare: false, max: 1 });
  const db = drizzle(client);

  const jobs = await db.select().from(ingestionJobs).orderBy(desc(ingestionJobs.createdAt));
  console.log(`Jobs found: ${jobs.length}\n`);
  for (const j of jobs) {
    console.log(
      `  key=${j.idempotencyKey ?? "(none)"}  status=${j.status}  attempts=${j.attempts}`,
    );
    console.log(
      `    disc=${j.discoveredCount}  ingested=${j.ingestedCount}  skipped=${j.skippedCount}  failed=${j.failedCount}`,
    );
    console.log(`    cursor=${j.cursor ? j.cursor.slice(0, 100) : "null"}`);
    console.log();
  }

  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
