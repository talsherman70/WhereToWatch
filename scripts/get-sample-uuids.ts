import { getDb } from '../src/lib/db';
async function main() {
  const db = getDb();
  const rows = await db.execute(`
    SELECT DISTINCT t.id, t.canonical_title, p.slug as provider_slug
    FROM titles t
    JOIN availability_observations ao ON ao.title_id = t.id
    JOIN providers p ON p.id = ao.provider_id
    WHERE ao.country_code = 'IL'
      AND ao.offer_type = 'SUBSCRIPTION'
      AND ao.status = 'VERIFIED'
      AND p.slug IN ('netflix', 'prime', 'apple', 'hbo', 'disney')
    ORDER BY t.id
    LIMIT 5
  `);
  console.log(JSON.stringify(rows, null, 2));
  process.exit(0);
}
main();
