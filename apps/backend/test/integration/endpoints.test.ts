import { describe, it, expect, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { buildServer } from '../../src/app.js';

const cfg: AppConfig = loadConfig({ RNG_SALT: 'test-salt', JWT_SECRET: 'test-secret' });

let app: FastifyInstance;
let repo: MemoryRepo;

async function registerAndGetToken(device: string, email?: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    payload: { device_id: device, ...(email ? { email, password: 'password123' } : {}) },
  });
  expect(res.statusCode).toBe(201);
  return res.json().accessToken;
}

/** Age all recorded actions so the 60s cooldown does not block a request. */
function bypassCooldown(): void {
  for (const action of repo.dailyActions) {
    action.created_at = new Date(Date.now() - 61_000);
  }
}

beforeAll(async () => {
  repo = new MemoryRepo();
  app = buildServer({ repo, config: cfg, disableRateLimit: true });
});

describe('health', () => {
  it('responds ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });
});

describe('auth flow', () => {
  it('registers device-only accounts', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: 'device-anon' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeTruthy();
  });

  it('registers email+password and logs in', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: 'device-email', email: 'a@b.c', password: 'password123' },
    });
    expect(reg.statusCode).toBe(201);
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { device_id: 'device-email', email: 'a@b.c', password: 'password123' },
    });
    expect(login.statusCode).toBe(200);
    // Wrong password is rejected.
    const bad = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { device_id: 'x', email: 'a@b.c', password: 'wrong-pass' },
    });
    expect(bad.statusCode).toBe(401);
  });

  it('rejects duplicate emails', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: 'd1', email: 'dup@x.y', password: 'password123' },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: 'd2', email: 'DUP@x.y', password: 'password123' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('email_taken');
  });

  it('rotates refresh tokens and invalidates the old one', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: 'device-rot' },
    });
    const { refreshToken } = reg.json();
    const first = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refresh_token: refreshToken },
    });
    expect(first.statusCode).toBe(200);
    const replay = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refresh_token: refreshToken },
    });
    expect(replay.statusCode).toBe(401);
    // The new refresh token still works.
    const second = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refresh_token: first.json().refreshToken },
    });
    expect(second.statusCode).toBe(200);
  });

  it('protects /v1/* routes without a token', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/me' });
    expect(res.statusCode).toBe(401);
  });

  it('logout revokes the refresh token immediately (M6)', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: 'device-logout' },
    });
    expect(reg.statusCode).toBe(201);
    const first = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refresh_token: reg.json().refreshToken },
    });
    expect(first.statusCode).toBe(200);
    const live = first.json().refreshToken;

    const out = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      payload: { refresh_token: live },
    });
    expect(out.statusCode).toBe(204);

    // The revoked token can neither refresh nor be revoked again.
    const dead = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refresh_token: live },
    });
    expect(dead.statusCode).toBe(401);
    const again = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      payload: { refresh_token: live },
    });
    expect(again.statusCode).toBe(204);
  });
});

describe('character creation', () => {
  it('creates a character with valid input', async () => {
    const token = await registerAndGetToken('char-dev');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Иван Кулак',
        background: 'muay_thai',
        traits: ['fast_legs'],
        allocation: { endurance: 5, speed: 5 },
        style: 'striker',
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json().player;
    expect(body).toMatchObject({
      name: 'Иван Кулак',
      style: 'striker',
      background: 'muay_thai',
      traits: ['fast_legs'],
      weight_class: 1,
      mmr: 1000,
    });
    // No numeric stats in the response.
    expect(JSON.stringify(body)).not.toMatch(/punch|potential/);
  });

  it('rejects invalid character input', async () => {
    const token = await registerAndGetToken('char-dev-2');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Too Many Traits',
        background: 'boxing',
        traits: ['iron_chin', 'engine', 'composure'],
        allocation: {},
        style: 'striker',
      },
    });
    expect(res.statusCode).toBe(400);
    const res2 = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Greedy Points',
        background: 'street',
        traits: [],
        allocation: { speed: 11 },
        style: 'balanced',
      },
    });
    expect(res2.statusCode).toBe(400);
  });

  it('allows only one character per account', async () => {
    const token = await registerAndGetToken('char-dev-3');
    const payload = {
      name: 'First',
      background: 'street',
      traits: [],
      allocation: {},
      style: 'balanced',
    };
    const first = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'c1' },
      payload,
    });
    expect(first.statusCode).toBe(201);
    const second = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'c2' },
      payload: { ...payload, name: 'Second' },
    });
    expect(second.statusCode).toBe(409);
  });

  it('is idempotent with the same Idempotency-Key', async () => {
    const token = await registerAndGetToken('char-dev-4');
    const payload = {
      name: 'Idem Potent',
      background: 'wrestling',
      traits: [],
      allocation: { endurance: 5, chin: 5 },
      style: 'wrestler',
    };
    const a = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'same-key' },
      payload,
    });
    const b = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'same-key' },
      payload,
    });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.json()).toEqual(a.json());
  });
});

describe('daily action endpoints', () => {
  let token: string;

  beforeAll(async () => {
    token = await registerAndGetToken('daily-dev');
    await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Daily Dev', background: 'boxing', traits: [], allocation: {}, style: 'striker' },
    });
  });

  it('trains at home and returns coach feedback without numbers', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/daily-action',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'd1' },
      payload: { training_id: 1, place: 'home' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.result).toBe('training');
    expect(typeof body.coach.ru).toBe('string');
    expect(body.injury).toBeNull();
  });

  it('requires an Idempotency-Key', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/daily-action',
      headers: { authorization: `Bearer ${token}` },
      payload: { training_id: 1, place: 'home' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('idempotency_key_required');
  });

  it('enforces the 60s technical cooldown', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/daily-action',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'd-cooldown' },
      payload: { training_id: 2, place: 'home' },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json().details.retry_after).toBeGreaterThan(0);
  });

  it('rejects unknown trainings and invalid places', async () => {
    bypassCooldown();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/daily-action',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'd-unknown' },
      payload: { training_id: 999, place: 'home' },
    });
    expect(res.statusCode).toBe(400);
    const res2 = await app.inject({
      method: 'POST',
      url: '/v1/daily-action',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'd-place' },
      payload: { training_id: 1, place: 'street' },
    });
    expect(res2.statusCode).toBe(400);
  });

  it('lists the training tree with qualitative metadata only', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/trainings',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const trainings = res.json().trainings;
    expect(trainings.length).toBeGreaterThanOrEqual(15);
    const t = trainings.find((x: { id: number }) => x.id === 1);
    expect(t.name).toEqual({ ru: 'Работа на мешке', en: 'Heavy bag work' });
    expect(t.intensity).toBe('medium');
    expect(t.category).toBe('striking');
    expect(t.focus[0]).toEqual({ ru: 'сила удара', en: 'punching power' });
    // No numeric weights or intensity values.
    expect(JSON.stringify(trainings)).not.toMatch(/"(intensity":\s*\d)/);
    expect(JSON.stringify(trainings)).not.toMatch(/punch_power/);
  });
});

describe('gym endpoints', () => {
  it('creates, invites, joins, views and leaves a gym', async () => {
    const owner = await registerAndGetToken('gym-owner');
    await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${owner}` },
      payload: { name: 'Owner Guy', background: 'street', traits: [], allocation: {}, style: 'balanced' },
    });
    const created = await app.inject({
      method: 'POST',
      url: '/v1/gyms',
      headers: { authorization: `Bearer ${owner}`, 'idempotency-key': 'g1' },
      payload: { name: 'Team Alpha', spec: 'boxing' },
    });
    expect(created.statusCode).toBe(201);
    const gymId = created.json().gym.gymId;

    const invite = await app.inject({
      method: 'POST',
      url: `/v1/gyms/${gymId}/invites`,
      headers: { authorization: `Bearer ${owner}` },
    });
    expect(invite.statusCode).toBe(201);
    const code = invite.json().code;

    const member = await registerAndGetToken('gym-member');
    await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${member}` },
      payload: { name: 'Member Guy', background: 'street', traits: [], allocation: {}, style: 'balanced' },
    });
    const joined = await app.inject({
      method: 'POST',
      url: `/v1/gyms/${gymId}/join`,
      headers: { authorization: `Bearer ${member}` },
      payload: { invite_code: code },
    });
    expect(joined.statusCode).toBe(200);

    const view = await app.inject({
      method: 'GET',
      url: `/v1/gyms/${gymId}`,
      headers: { authorization: `Bearer ${member}` },
    });
    expect(view.statusCode).toBe(200);
    const gym = view.json();
    expect(gym.members).toHaveLength(2);
    expect(gym.activity).toBe('low'); // nobody trained in the last 24h yet
    expect(gym.bonus).toBe('none');
    expect(gym.your_role).toBe('member');

    const left = await app.inject({
      method: 'POST',
      url: `/v1/gyms/${gymId}/leave`,
      headers: { authorization: `Bearer ${member}` },
    });
    expect(left.statusCode).toBe(200);
  });

  it('leaderboards respond', async () => {
    const token = await registerAndGetToken('lb-dev');
    await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'LB Guy', background: 'street', traits: [], allocation: {}, style: 'balanced' },
    });
    const elo = await app.inject({
      method: 'GET',
      url: '/v1/leaderboards?type=elo',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(elo.statusCode).toBe(200);
    expect(elo.json().rows.length).toBeGreaterThan(0);
    expect(elo.json().rows[0]).toHaveProperty('mmr');
    const gyms = await app.inject({
      method: 'GET',
      url: '/v1/gyms/leaderboard',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(gyms.statusCode).toBe(200);
  });
});

describe('profile', () => {
  it('shows identity, condition and wallet — never stats', async () => {
    const token = await registerAndGetToken('me-dev');
    await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Me Guy', background: 'karate', traits: ['engine'], allocation: { speed: 4 }, style: 'striker' },
    });
    const res = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.player.name).toBe('Me Guy');
    expect(body.player.mmr).toBe(1000);
    expect(body.condition.state).toBe('fresh');
    expect(body.wallet.soft).toBeGreaterThan(0);
  });
});
