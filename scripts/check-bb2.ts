import { getDb } from '../src/lib/db';
async function main() {
  const db = getDb();
  const id = 'e67e0fa2-5b2b-489f-b121-7fd5809e99c9';
  const scopes = await db.execute(`SELECT scope, COUNT(*) as cnt FROM availability_observations WHERE title_id = '${id}' GROUP BY scope`);
  console.log('SCOPES:', JSON.stringify(scopes));
  const seasons = await db.execute(`SELECT id, season_number FROM seasons WHERE title_id = '${id}' ORDER BY season_number LIMIT 5`);
  console.log('SEASONS:', JSON.stringify(seasons));
  process.exit(0);
}
main();
