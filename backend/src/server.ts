import { env } from './config/env.js';
import { closeDb, ensureInitialized } from './db/pool.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';

await ensureInitialized();
const app = createApp();
const server = app.listen(env.port, () => {
  logger.info({ port: env.port, env: env.nodeEnv }, 'propertysphere_api_listening');
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'graceful_shutdown_started');
  server.close(async () => {
    await closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
