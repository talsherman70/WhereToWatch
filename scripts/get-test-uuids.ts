import { getDb } from '../src/lib/db';
async function main() {
  const db = getDb();
  // A Netflix movie for basic detail test
  const movies = await db.execute(`
    SELECT DISTINCT t.id, t.canonical_title, t.type, t.rating
    FROM titles t
    JOIN availability_observations ao ON ao.title_id = t.id
    JOIN providers p ON p.id = ao.provider_id
    WHERE ao.country_code = 'IL' AND ao.offer_type = 'SUBSCRIPTION' AND ao.status = 'VERIFIED'
      AND p.slug = 'netflix' AND t.type = 'MOVIE'
    ORDER BY t.rating DESC NULLS LAST LIMIT 2
  `);
  console.log('MOVIES:', JSON.stringify(movies, null, 2));

  // A series with season data
  const series = await db.execute(`
    SELECT DISTINCT t.id, t.canonical_title, t.season_count
    FROM titles t
    JOIN availability_observations ao ON ao.title_id = t.id
    JOIN providers p ON p.id = ao.provider_id
    WHERE ao.country_code = 'IL' AND ao.offer_type = 'SUBSCRIPTION' AND ao.status = 'VERIFIED'
      AND p.slug = 'netflix' AND t.type = 'SERIES' AND t.season_count >= 1
    ORDER BY t.rating DESC NULLS LAST LIMIT 2
  `);
  console.log('SERIES:', JSON.stringify(series, null, 2));

  // Any stale entry
  const stale = await db.execute(`
    SELECT DISTINCT t.id, t.canonical_title, ao.status
    FROM titles t
    JOIN availability_observations ao ON ao.title_id = t.id
    WHERE ao.status = 'STALE' LIMIT 1
  `);
  console.log('STALE:', JSON.stringify(stale, null, 2));

  process.exit(0);
}
main();
