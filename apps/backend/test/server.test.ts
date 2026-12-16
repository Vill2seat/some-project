import { describe, it, expect } from 'vitest';
import { buildServer } from '../src/app.js';
import { loadConfig } from '../src/config.js';

describe('backend stub', () => {
  it('health endpoint responds ok', async () => {
    const app = buildServer({
      config: loadConfig({ RNG_SALT: 'test-salt', JWT_SECRET: 'test-secret' }),
      disableRateLimit: true,
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});
