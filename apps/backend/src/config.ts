import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Server configuration from environment variables (see .env.example).
 * Business defaults here are technical constants only — game balance
 * constants live in the engine config / DB (docs/balance.md).
 */
export interface AppConfig {
  port: number;
  databaseUrl: string | null;
  redisUrl: string | null;
  jwtSecret: string;
  /** Technical anti-spam cooldown between daily actions, seconds. */
  cooldownSeconds: number;
  startingSoftCurrency: number;
  gymFeeSoft: number;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  rateLimitMaxPerMinute: number;
  /** Stricter per-IP limit for auth endpoints (brute-force surface). */
  authRateLimitMaxPerMinute: number;
  /** Salt mixed into deterministic per-action RNG seeds. */
  rngSalt: string;
  /** Fight event log storage backend ('fs' in MVP; 's3' is a wiring point). */
  storageBackend: string;
  /** Local directory for fight event logs when storageBackend = 'fs'. */
  fightLogDir: string;
  /** Admin key for scheduler force-phase; admin routes disabled when null. */
  adminKey: string | null;
  /** Soft currency per tournament win before multipliers (ledger reason 1). */
  winRewardSoft: number;
  /** CORS origin for direct client access ('*' = any, for local dev). */
  corsOrigin: string;
}

function readEnvFile(dir: string): void {
  // Minimal .env loader (KEY=VALUE lines) — avoids a runtime dependency.
  const envPath = resolve(dir, '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

/**
 * Fail-fast guard: in production, security-critical secrets must come from
 * the environment. Starting with an insecure default (or '*'-CORS) would be
 * a silent vulnerability, so the process refuses to boot instead.
 */
function requireEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') {
    throw new Error(`${key} is required when NODE_ENV=production`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, envDir?: string): AppConfig {
  if (envDir) readEnvFile(envDir);
  const production = env.NODE_ENV === 'production';
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL ?? null,
    redisUrl: env.REDIS_URL || null,
    jwtSecret: production
      ? requireEnv(env, 'JWT_SECRET')
      : env.JWT_SECRET ?? 'dev-only-change-me',
    cooldownSeconds: Number(env.COOLDOWN_SECONDS ?? 60),
    startingSoftCurrency: Number(env.STARTING_SOFT_CURRENCY ?? 1000),
    gymFeeSoft: Number(env.GYM_FEE_SOFT ?? 500),
    accessTokenTtlSeconds: Number(env.ACCESS_TOKEN_TTL_SECONDS ?? 900),
    refreshTokenTtlDays: Number(env.REFRESH_TOKEN_TTL_DAYS ?? 30),
    rateLimitMaxPerMinute: Number(env.RATE_LIMIT_MAX_PER_MINUTE ?? 240),
    // Auth endpoints are the brute-force surface (token guessing, device
    // registration spam): a much tighter per-IP budget than game actions.
    authRateLimitMaxPerMinute: Number(env.AUTH_RATE_LIMIT_MAX_PER_MINUTE ?? 30),
    rngSalt: production
      ? requireEnv(env, 'RNG_SALT')
      : env.RNG_SALT ?? 'dev-only-salt',
    storageBackend: env.STORAGE_BACKEND ?? 'fs',
    fightLogDir: env.FIGHT_LOG_DIR ?? './data/fights',
    adminKey: env.ADMIN_KEY ?? null,
    winRewardSoft: Number(env.WIN_REWARD_SOFT ?? 100),
    // CORS origin for direct mobile/web client access. '*' (default) suits
    // local development; production must name an explicit origin.
    corsOrigin: production
      ? requireEnv(env, 'CORS_ORIGIN')
      : env.CORS_ORIGIN ?? '*',
  };
}
