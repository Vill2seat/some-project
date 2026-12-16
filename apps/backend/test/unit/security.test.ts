import { describe, it, expect, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../../src/config.js';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { buildServer } from '../../src/app.js';

/**
 * Production-readiness guards (block 1 of the lead's plan): fail-fast
 * secrets in production, constant-time admin key check, and a stricter
 * per-IP rate limit on the auth surface.
 */

describe('loadConfig: fail-fast in production', () => {
  it('throws when JWT_SECRET is missing in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', RNG_SALT: 's', CORS_ORIGIN: 'https://app.example' }),
    ).toThrow(/JWT_SECRET is required/);
  });

  it('throws when RNG_SALT is missing in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'j', CORS_ORIGIN: 'https://app.example' }),
    ).toThrow(/RNG_SALT is required/);
  });

  it('throws when CORS_ORIGIN is missing in production (no silent "*")', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'j', RNG_SALT: 's' }),
    ).toThrow(/CORS_ORIGIN is required/);
  });

  it('throws when CORS_ORIGIN is empty in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'j', RNG_SALT: 's', CORS_ORIGIN: '' }),
    ).toThrow(/CORS_ORIGIN is required/);
  });

  it('accepts a fully configured production environment', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production',
      JWT_SECRET: 'prod-jwt',
      RNG_SALT: 'prod-salt',
      CORS_ORIGIN: 'https://app.example',
    });
    expect(cfg.jwtSecret).toBe('prod-jwt');
    expect(cfg.rngSalt).toBe('prod-salt');
    expect(cfg.corsOrigin).toBe('https://app.example');
  });

  it('keeps development defaults (no fail-fast without NODE_ENV=production)', () => {
    const cfg = loadConfig({});
    expect(cfg.jwtSecret).toBe('dev-only-change-me');
    expect(cfg.rngSalt).toBe('dev-only-salt');
    expect(cfg.corsOrigin).toBe('*');
  });
});

describe('admin key: constant-time comparison', () => {
  const cfg = loadConfig({ RNG_SALT: 'sec-salt', JWT_SECRET: 'sec-secret', ADMIN_KEY: 'correct-admin-key' });
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildServer({ repo: new MemoryRepo(), config: cfg, disableRateLimit: true });
  });

  async function post(key: string): Promise<{ statusCode: number }> {
    return app.inject({
      method: 'POST',
      url: '/v1/admin/scheduler',
      headers: { 'x-admin-key': key },
      payload: { action: 'tick' },
    });
  }

  it('denies a wrong key of a different length with 403 (no 500, no length oracle)', async () => {
    expect((await post('short')).statusCode).toBe(403);
    expect((await post('a-much-longer-key-than-the-real-admin-key-ever-was')).statusCode).toBe(403);
  });

  it('denies a wrong key of the correct length with 403', async () => {
    expect((await post('xxxxxxxxxxxxxxx')).statusCode).toBe(403);
  });

  it('accepts the correct key', async () => {
    const res = await post('correct-admin-key');
    expect(res.statusCode).toBe(200);
  });

  it('denies a missing key header with 403', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/admin/scheduler', payload: { action: 'tick' } });
    expect(res.statusCode).toBe(403);
  });
});

describe('rate limits: auth stricter than game routes', () => {
  // High global budget, tiny auth budget: only the auth surface may 429.
  const cfg = loadConfig({
    RNG_SALT: 'rl-salt',
    JWT_SECRET: 'rl-secret',
    RATE_LIMIT_MAX_PER_MINUTE: '1000',
    AUTH_RATE_LIMIT_MAX_PER_MINUTE: '5',
  });
  let app: FastifyInstance;

  beforeAll(() => {
    app = buildServer({ repo: new MemoryRepo(), config: cfg });
  });

  it('returns 429 after the auth budget is exhausted', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        payload: { device_id: `rl-device-${i}` },
      });
      statuses.push(res.statusCode);
    }
    // The first 5 registrations are processed (201), then the budget is out.
    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(2);
  });

  it('non-auth routes keep the wide game budget (no 429 there)', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
    }
  });
});
