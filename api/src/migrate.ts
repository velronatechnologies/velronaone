import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool } from './db';

async function main() {
  const sql = readFileSync(join(__dirname, '..', 'sql', '001_initial.sql'), 'utf8');
  await pool.query(sql);
  console.log('Database schema ready');
  await pool.end();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
