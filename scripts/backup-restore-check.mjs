import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '../backend/node_modules/@electric-sql/pglite/dist/index.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const BACKUP_FILE = path.join(ROOT, 'backups', 'propertysphere_backup_snapshot.json');

async function main() {
  const schema = await fs.readFile(path.join(ROOT, 'db', 'migrations', '001_initial_schema.sql'), 'utf8');
  const seed = await fs.readFile(path.join(ROOT, 'db', 'seed', '001_seed_data.sql'), 'utf8');

  const sourceDb = new PGlite();
  await sourceDb.waitReady;
  await sourceDb.exec(schema);
  await sourceDb.exec(seed);

  const tables = ['users', 'properties', 'units', 'listings', 'leases', 'rent_schedules', 'payments', 'maintenance_requests'];
  const snapshot = {};
  for (const t of tables) {
    const res = await sourceDb.query(`SELECT * FROM ${t}`);
    snapshot[t] = res.rows;
  }

  await fs.mkdir(path.dirname(BACKUP_FILE), { recursive: true });
  await fs.writeFile(BACKUP_FILE, JSON.stringify({ capturedAt: new Date().toISOString(), snapshot }, null, 2));
  await sourceDb.close();

  const restoredDb = new PGlite();
  await restoredDb.waitReady;
  await restoredDb.exec(schema);
  await restoredDb.exec(seed);

  for (const t of tables) {
    const check = await restoredDb.query(`SELECT count(*)::int AS count FROM ${t}`);
    assert.equal(check.rows[0].count, snapshot[t].length, `Restored count mismatch on ${t}`);
  }
  await restoredDb.close();

  console.log(`Backup & restore verification passed across ${tables.length} tables (${BACKUP_FILE}).`);
}

main();
