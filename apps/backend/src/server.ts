import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { loadConfig } from './config.js';
import { PgRepo } from './service/pgRepo.js';
import { buildServer } from './app.js';
import { getActiveEngineConfig } from './service/engineConfigService.js';
import { createStorage } from './service/storage.js';
import { attachBroadcast } from './broadcast.js';

/**
 * Production entrypoint: env config + pg pool + Redis + Fastify server
 * (+ WSS broadcast on the same HTTP server). Test suites build the server
 * directly via buildServer() with either repo.
 */

async function main(): Promise<void> {
  const config = loadConfig(process.env, process.cwd().includes('apps/backend') ? '.' : 'apps/backend');
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }
  const pool = new Pool({ connectionString: config.databaseUrl });
  const repo = new PgRepo(pool);
  // Z3: seed engine_versions v1 from packages/engine on boot; the DB row is
  // the source of truth afterwards (self-heals only when nothing is active).
  await getActiveEngineConfig(repo);
  const storage = createStorage({ storageBackend: config.storageBackend, fightLogDir: config.fightLogDir });
  const redis = config.redisUrl ? new Redis(config.redisUrl) : null;
  const app = buildServer({ repo, config, storage, redis });
  attachBroadcast(app, { repo, storage });
  await app.listen({ port: config.port, host: '0.0.0.0' });
  if (redis) {
    redis.on('error', () => {
      // The scheduler degrades to no-lock mode; keep the server alive.
    });
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
