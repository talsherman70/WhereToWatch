import { getDb } from '../src/lib/db';
async function main() {
  const db = getDb();
  const id = 'e67e0fa2-5b2b-489f-b121-7fd5809e99c9';
  
  // Title info
  const title = await db.execute(`SELECT id, canonical_title, synopsis, season_count, type FROM titles WHERE id = '${id}'`);
  console.log('TITLE:', JSON.stringify(title));
  
  // Availability observations (title-level)
  const avail = await db.execute(`SELECT ao.*, p.slug FROM availability_observations ao JOIN providers p ON p.id = ao.provider_id WHERE ao.title_id = '${id}' AND ao.scope = 'TITLE' LIMIT 3`);
  console.log('TITLE-AVAIL:', JSON.stringify(avail));
  
  // Season-level observations  
  const seasons = await db.execute(`SELECT ao.season_number, ao.scope, ao.status, p.slug FROM availability_observations ao JOIN providers p ON p.id = ao.provider_id WHERE ao.title_id = '${id}' AND ao.scope = 'SEASON' LIMIT 5`);
  console.log('SEASON-AVAIL:', JSON.stringify(seasons));
  
  // Deep links
  const links = await db.execute(`SELECT ao.deep_link, p.slug FROM availability_observations ao JOIN providers p ON p.id = ao.provider_id WHERE ao.title_id = '${id}' AND ao.deep_link IS NOT NULL LIMIT 2`);
  console.log('DEEP-LINKS:', JSON.stringify(links));
  
  process.exit(0);
}
main();
