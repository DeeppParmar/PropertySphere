import { closeDb, runMigrations } from './pool.js';

const applied = await runMigrations();
console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Migrations up to date.');
await closeDb();
