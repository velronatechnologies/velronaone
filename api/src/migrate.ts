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
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(readFileSync(join(directory, migration), 'utf8'));
      await client.query('COMMIT');
      console.log(JSON.stringify({ event: 'migration_applied', migration }));
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      const sqlState = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'unknown';
      console.error(JSON.stringify({ event: 'migration_failed', migration, sqlState }));
      throw error;
    } finally {
      client.release();
    }
  }
  console.log(JSON.stringify({ event: 'database_schema_ready', migrationCount: migrations.length }));
}
main().catch(async () => { await pool.end(); process.exitCode = 1; });
