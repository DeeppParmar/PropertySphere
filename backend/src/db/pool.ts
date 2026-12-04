import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { env } from '../config/env.js';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

let pgPool: pg.Pool | null = null;
let pgliteInstance: PGlite | null = null;
let initPromise: Promise<void> | null = null;
let initDone = false;

function resolveRootDir(): string {
  const cwd = process.cwd();
  const candidates = [
    cwd,
    path.resolve(cwd, '..'),
    path.resolve(import.meta.dirname, '..', '..', '..'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'db', 'migrations'))) return dir;
  }
  return path.resolve(cwd, '..');
}

function resolvePgliteDir(): string | undefined {
  if (process.env.PGLITE_DATA_DIR === 'memory' || process.env.NODE_ENV === 'test') return undefined;
  if (process.env.PGLITE_DATA_DIR) return process.env.PGLITE_DATA_DIR;
  if (env.isVercel) return '/tmp/.propertysphere-pglite';
  return path.join(resolveRootDir(), '.local-pglite');
}

/** Parses PostgreSQL connection URIs safely even with special characters in passwords. */
export function buildPgPoolConfig(connectionUrl: string, max: number): pg.PoolConfig {
  const trimmed = connectionUrl.trim();
  const match = trimmed.match(/^(postgres(?:ql)?):\/\/(.+)$/i);
  if (match) {
    const rest = match[2];
    const atIdx = rest.lastIndexOf('@');
    if (atIdx !== -1) {
      const creds = rest.slice(0, atIdx);
      const hostAndPath = rest.slice(atIdx + 1);
      const colonIdx = creds.indexOf(':');
      if (colonIdx !== -1) {
        const rawUser = creds.slice(0, colonIdx);
        const rawPassword = creds.slice(colonIdx + 1);
        const slashIdx = hostAndPath.indexOf('/');
        const hostPort = slashIdx === -1 ? hostAndPath : hostAndPath.slice(0, slashIdx);
        const pathAndQuery = slashIdx === -1 ? 'postgres' : hostAndPath.slice(slashIdx + 1);
        const qIdx = pathAndQuery.indexOf('?');
        const dbName = (qIdx === -1 ? pathAndQuery : pathAndQuery.slice(0, qIdx)) || 'postgres';
        const lastColon = hostPort.lastIndexOf(':');
        const host = lastColon === -1 ? hostPort : hostPort.slice(0, lastColon);
        const port = lastColon === -1 ? 5432 : Number(hostPort.slice(lastColon + 1)) || 5432;
        const safeDecode = (val: string) => {
          try {
            return decodeURIComponent(val);
          } catch {
            return val;
          }
        };
        const useSsl = host !== 'localhost' && host !== '127.0.0.1';
        return {
          host,
          port,
          user: safeDecode(rawUser),
          password: safeDecode(rawPassword),
          database: dbName,
          max,
          ssl: useSsl ? { rejectUnauthorized: false } : undefined,
        };
      }
    }
  }
  const useSsl = !trimmed.includes('localhost') && !trimmed.includes('127.0.0.1');
  return {
    connectionString: trimmed,
    max,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  };
}

async function getRawClient(): Promise<{ kind: 'pg'; pool: pg.Pool } | { kind: 'pglite'; db: PGlite }> {
  if (env.databaseUrl) {
    if (!pgPool) {
      pgPool = new pg.Pool(buildPgPoolConfig(env.databaseUrl, env.isVercel ? 5 : 20));
    }
    return { kind: 'pg', pool: pgPool };
  }
  if (!pgliteInstance) {
    const dir = resolvePgliteDir();
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      pgliteInstance = new PGlite(dir);
    } else {
      pgliteInstance = new PGlite();
    }
    await pgliteInstance.waitReady;
  }
  return { kind: 'pglite', db: pgliteInstance };
}

export async function rawQuery<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  const client = await getRawClient();
  if (client.kind === 'pg') {
    const res = await client.pool.query(sql, params);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
  }
  const res = await client.db.query<T>(sql, params);
  return { rows: res.rows, rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0) };
}

export async function rawExec(sql: string): Promise<void> {
  const client = await getRawClient();
  if (client.kind === 'pg') {
    await client.pool.query(sql);
    return;
  }
  await client.db.exec(sql);
}

export async function runMigrations(): Promise<string[]> {
  const root = resolveRootDir();
  const migDir = path.join(root, 'db', 'migrations');
  await rawExec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  const appliedRes = await rawQuery<{ version: string }>('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.version));

  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
    await rawExec(sql);
    await rawQuery('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING', [file]);
    newlyApplied.push(file);
  }
  return newlyApplied;
}

export async function runSeed(): Promise<void> {
  const root = resolveRootDir();
  const seedFile = path.join(root, 'db', 'seed', '001_seed_data.sql');
  if (!fs.existsSync(seedFile)) return;
  const existing = await rawQuery<{ count: string }>('SELECT count(*)::text AS count FROM users');
  if (Number(existing.rows[0]?.count ?? 0) > 0) return;
  const sql = fs.readFileSync(seedFile, 'utf8');
  await rawExec(sql);
}

export async function ensureInitialized(): Promise<void> {
  if (initDone) return;
  if (!initPromise) {
    initPromise = (async () => {
      await runMigrations();
      await runSeed();
      initDone = true;
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  await ensureInitialized();
  return rawQuery<T>(sql, params);
}

export async function withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
  await ensureInitialized();
  const client = await getRawClient();
  if (client.kind === 'pg') {
    const conn = await client.pool.connect();
    try {
      await conn.query('BEGIN');
      const result = await fn({
        async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const res = await conn.query(sql, params);
          return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
        },
      });
      await conn.query('COMMIT');
      return result;
    } catch (err) {
      await conn.query('ROLLBACK');
      throw err;
    } finally {
      conn.release();
    }
  }
  return client.db.transaction(async (tx) => {
    return fn({
      async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
        const res = await tx.query<R>(sql, params);
        return { rows: res.rows, rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0) };
      },
    });
  });
}

export async function checkDbReady(): Promise<boolean> {
  try {
    await query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closeDb(): Promise<void> {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (pgliteInstance) {
    await pgliteInstance.close();
    pgliteInstance = null;
  }
  initDone = false;
  initPromise = null;
}
