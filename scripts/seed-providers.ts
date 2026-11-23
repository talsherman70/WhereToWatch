/**
 * Seed the four v1 providers into the providers table.
 *
 * Idempotent: uses ON CONFLICT DO UPDATE so it is safe to run multiple times.
 * Run with: npx tsx --env-file .env.local scripts/seed-providers.ts
 */

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { providers } from "../src/lib/db/schema";
import { PROVIDER_DISPLAY_NAMES, V1_PROVIDER_SLUGS } from "../src/config/providers";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");

  const client = postgres(url, { prepare: false, max: 1 });
  const db = drizzle(client);

  console.log("Seeding v1 providers...");

  for (const slug of V1_PROVIDER_SLUGS) {
    const displayName = PROVIDER_DISPLAY_NAMES[slug];
    const result = await db
      .insert(providers)
      .values({ slug, displayName, active: true })
      .onConflictDoUpdate({
        target: providers.slug,
        set: { displayName, active: true, updatedAt: new Date() },
      })
      .returning({ id: providers.id, slug: providers.slug });

    console.log(`  ${result[0]?.slug} → ${result[0]?.id}`);
  }

  console.log("Done.");
  await client.end();
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
