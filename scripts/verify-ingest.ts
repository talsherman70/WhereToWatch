/**
 * Verification query: counts ingested titles per provider from the DB.
 * Run: npx tsx --env-file .env.local scripts/verify-ingest.ts
 */
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { sql } from "drizzle-orm";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL not set");
  const client = postgres(url, { prepare: false, max: 1 });
  const db = drizzle(client);

  // Titles per provider with subscription eligibility
  const perProvider = await db.execute(sql`
    SELECT
      p.slug,
      p.display_name,
      COUNT(DISTINCT ao.title_id) AS eligible_titles,
      SUM(CASE WHEN ao.scope = 'SEASON' THEN 1 ELSE 0 END) AS season_observations,
      SUM(CASE WHEN ao.scope = 'TITLE'  THEN 1 ELSE 0 END) AS title_observations
    FROM availability_observations ao
    JOIN providers p ON p.id = ao.provider_id
    WHERE ao.offer_type = 'SUBSCRIPTION'
      AND ao.status IN ('VERIFIED', 'STALE')
      AND ao.country_code = 'IL'
    GROUP BY p.slug, p.display_name
    ORDER BY p.slug
  `);

  // Total titles and type breakdown
  const totals = await db.execute(sql`
    SELECT
      t.type,
      COUNT(*) AS count
    FROM titles t
    GROUP BY t.type
  `);

  // Genre count
  const genreCount = await db.execute(sql`SELECT COUNT(*) AS count FROM genres`);

  console.log("\n=== Supabase Verification Report ===\n");

  console.log("Eligible titles per provider (subscription, VERIFIED/STALE, IL):");
  console.log(
    "  Provider".padEnd(12) + "Display Name".padEnd(16) + "Titles".padEnd(10) + "Title-obs".padEnd(12) + "Season-obs",
  );
  console.log("  " + "-".repeat(60));
  let totalEligible = 0;
  for (const row of perProvider as unknown as Array<{ slug: string; display_name: string; eligible_titles: string; title_observations: string; season_observations: string }>) {
    totalEligible += Number(row.eligible_titles);
    console.log(
      `  ${row.slug.padEnd(10)} ${row.display_name.padEnd(16)} ${String(row.eligible_titles).padEnd(10)} ${String(row.title_observations).padEnd(12)} ${row.season_observations}`,
    );
  }
  console.log(`\n  Total eligible titles: ${totalEligible}`);

  console.log("\nTitle type breakdown (all titles in DB):");
  let totalTitles = 0;
  for (const row of totals as unknown as Array<{ type: string; count: string }>) {
    totalTitles += Number(row.count);
    console.log(`  ${row.type}: ${row.count}`);
  }
  console.log(`  Total: ${totalTitles}`);

  console.log(`\nGenres in DB: ${(genreCount as unknown as Array<{ count: string }>)[0]?.count}`);

  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
