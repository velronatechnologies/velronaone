import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool } from './db';

async function main() {
  const directory = join(__dirname, '..', 'sql');
  const migrations = readdirSync(directory)
    .filter((file) => /^\d+_.*\.sql$/.test(file))
    .sort();
  for (const migration of migrations) {
    await pool.query(readFileSync(join(directory, migration), 'utf8'));
    console.log(`Applied ${migration}`);
  }
  console.log('Database schema ready');
  await pool.end();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
