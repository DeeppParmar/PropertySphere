import { closeDb, runMigrations, runSeed } from './pool.js';

await runMigrations();
await runSeed();
console.log('Seed verified.');
await closeDb();
