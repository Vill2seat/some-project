import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { FsStorage } from '../../src/service/storage.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { buildServer, type BuildServerOptions } from '../../src/app.js';
import { createCharacter } from '../../src/service/playerService.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

/**
 * Season HTTP surface (docs/roadmap.md stage 2): tournament view and
 * registration, finished-fight view without server-side numbers,
 * notifications read flow and the admin-key guard of the scheduler endpoint.
 */

const cfg: AppConfig = loadConfig({
  JWT_SECRET: 'season-routes-secret',
  RNG_SALT: 'season-routes-salt',
  ADMIN_KEY: 'route-admin-key',
  WIN_REWARD_SOFT: '100',
});

const cfgNoAdmin: AppConfig = loadConfig({
  JWT_SECRET: 'season-routes-secret',
  RNG_SALT: 'season-routes-salt',
});

let app: FastifyInstance;
let appNoAdmin: FastifyInstance;
let repo: MemoryRepo;
let accessToken = '';
let userId = 0;

function makeOptions(config: AppConfig, database: MemoryRepo): BuildServerOptions {
  return {
    repo: database,
    config,
    storage: new FsStorage(join(tmpdir(), `mma-routes-test-${process.pid}-${Date.now()}`)),
    disableRateLimit: true,
  };
}

beforeAll(async () => {
  repo = new MemoryRepo();
  app = buildServer(makeOptions(cfg, repo));
  appNoAdmin = buildServer(makeOptions(cfgNoAdmin, new MemoryRepo()));
  await Promise.all([app.ready(), appNoAdmin.ready()]);

  const reg = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    payload: { device_id: 'routes-dev' },
  });
  accessToken = reg.json().accessToken as string;
  userId = Number((app.jwt.decode(accessToken) as { sub: string }).sub);
  // A player row is required for tournament registration.
  await createCharacter(repo, cfg, userId, {
    name: 'Routes Human',
    background: 'boxing',
    traits: ['iron_chin'],
    allocation: { speed: 5, chin: 5 },
    style: 'striker',
  });
});

afterAll(async () => {
  await Promise.all([app.close(), appNoAdmin.close()]);
});

const auth = (): { authorization: string } => ({ authorization: `Bearer ${accessToken}` });

describe('GET /v1/tournament', () => {
  it('returns the current season view without authentication required fields leaking', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/tournament', headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.season).toBe(new Date().getUTCFullYear() * 12 + new Date().getUTCMonth());
    expect(typeof body.tournamentId).toBe('number');
    expect(['upcoming', 'registration', 'locked', 'running', 'finished']).toContain(body.state);
    expect(body.participants).toBe(0);
    expect(body.registered).toBe(false);
  });

  it('requires authentication', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/tournament' });
    expect(res.statusCode).toBe(401);
  });

  it('answers CORS preflight for direct client access', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/v1/tournament',
      headers: { origin: 'http://localhost:8080', 'access-control-request-method': 'GET' },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });
});

describe('POST /v1/tournament/register', () => {
  it('registers inside the window and is rejected after the 20th (calendar-dependent)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/tournament/register',
      headers: auth(),
      payload: {},
    });
    const day = new Date().getUTCDate();
    if (day <= 20) {
      expect(res.statusCode).toBe(200);
      expect(res.json().registered).toBe(true);
      const view = await app.inject({ method: 'GET', url: '/v1/tournament', headers: auth() });
      expect(view.json().registered).toBe(true);
      expect(view.json().participants).toBe(1);

      // Tournament-screen contract: window dates and the caller's tactics.
      const body = view.json();
      expect(new Date(body.reg_opens_at).getUTCDate()).toBe(1);
      expect(new Date(body.reg_closes_at).getUTCDate()).toBe(20);
      expect(new Date(body.tactics_deadline_at).getUTCDate()).toBe(24);
      expect(new Date(body.rounds_start_at).getUTCDate()).toBe(25);
      expect(body.bracket_size).toBeNull(); // grid is drawn at the hard close
      expect(body.my_tactics).not.toBeNull(); // default tactics on registration
      expect(body.tactics_locked).toBe(false);
      expect(body.bracket).toEqual([]);

      // Tactics change before the deadline is reflected in the view.
      const put = await app.inject({
        method: 'PUT',
        url: '/v1/tournament/tactics',
        headers: auth(),
        payload: { tactics: { td_frequency: 0.2, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 } },
      });
      expect(put.statusCode).toBe(200);
      const view2 = await app.inject({ method: 'GET', url: '/v1/tournament', headers: auth() });
      expect(view2.json().my_tactics).toMatchObject({ td_frequency: 0.2 });

      // Admin hard close: the grid is drawn and becomes visible per round.
      const close = await app.inject({
        method: 'POST',
        url: '/v1/admin/scheduler',
        headers: { 'x-admin-key': 'route-admin-key' },
        payload: { action: 'close_registration' },
      });
      expect(close.statusCode).toBe(200);

      const view3 = await app.inject({ method: 'GET', url: '/v1/tournament', headers: auth() });
      const after = view3.json();
      expect(after.state).toBe('locked');
      expect(after.bracket_size).toBe(16); // solo human + bot fill
      expect(after.total_rounds).toBe(4);
      expect(after.bracket[0]!.round).toBe(1);
      expect(after.bracket[0]!.matches).toHaveLength(8);
      expect(
        after.bracket[0]!.matches.every(
          (m: { a: { name: string | null } | null; b: { name: string | null } | null }) =>
            m.a !== null && m.b !== null && typeof m.a.name === 'string' && typeof m.b.name === 'string',
        ),
      ).toBe(true);
      expect(after.bracket[0]!.matches.every((m: { finished: boolean }) => m.finished === false)).toBe(true);
    } else {
      // Hard window close (vision 1.3): past the 20th registration is over.
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe('registration_closed');
    }
  });
});

describe('fight view', () => {
  it('returns the public result but never the stats snapshot', async () => {
    const player = (await repo.findPlayerByUserId(userId))!;
    const fightId = await repo.insertFight({
      tournament_id: null,
      bracket_id: null,
      fighter_a: player.id,
      fighter_b: player.id,
      stats_snapshot: { punch_power: 999, secret: 'server-only' },
      tactics_snapshot: { pace: 'high' },
      engine_version: 1,
      engine_seed: 42,
      result: { winner: player.id, rounds: 3 },
      events_url: null,
    });
    const res = await app.inject({ method: 'GET', url: `/v1/fights/${fightId}` });
    expect(res.statusCode).toBe(200);
    const text = res.body;
    expect(text).not.toContain('punch_power');
    expect(text).not.toContain('server-only');
    expect(res.json().result.winner).toBe(player.id);
  });

  it('404 for unknown fights', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/fights/999999' });
    expect(res.statusCode).toBe(404);
  });
});

describe('notifications', () => {
  it('lists unread notifications and marks them read', async () => {
    // The forced close_registration in the register test above may have
    // delivered a bracket_created to this user (calendar-dependent), so the
    // baseline is read dynamically and two known rows are added on top.
    const baseline = await app.inject({ method: 'GET', url: '/v1/notifications', headers: auth() });
    const beforeCount = baseline.json().unread as number;

    await repo.insertNotification(userId, 'fight_result', {
      fight_id: 1, opponent: 'Bot', outcome: 'win', method: 'ko',
    });
    await repo.insertNotification(userId, 'bracket_created', { bracket_size: 16, rounds: 4 });

    const before = await app.inject({ method: 'GET', url: '/v1/notifications', headers: auth() });
    expect(before.statusCode).toBe(200);
    expect(before.json().unread).toBe(beforeCount + 2);
    expect(before.json().notifications).toHaveLength(beforeCount + 2);

    const read = await app.inject({ method: 'POST', url: '/v1/notifications/read', headers: auth() });
    expect(read.statusCode).toBe(204);

    const after = await app.inject({ method: 'GET', url: '/v1/notifications', headers: auth() });
    expect(after.json().unread).toBe(0);
    expect(after.json().notifications.every((n: { read: boolean }) => n.read)).toBe(true);
  });

  it('requires authentication', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/notifications' });
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /v1/admin/scheduler', () => {
  it('is 503 when ADMIN_KEY is not configured', async () => {
    const res = await appNoAdmin.inject({
      method: 'POST',
      url: '/v1/admin/scheduler',
      headers: { 'x-admin-key': 'anything' },
      payload: { action: 'tick' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe('admin_disabled');
  });

  it('rejects a wrong admin key with 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/admin/scheduler',
      headers: { 'x-admin-key': 'wrong-key' },
      payload: { action: 'tick' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('runs a forced tick with the correct admin key', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/admin/scheduler',
      headers: { 'x-admin-key': 'route-admin-key' },
      payload: { action: 'tick' },
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().actions)).toBe(true);
  });

  it('rejects unknown actions with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/admin/scheduler',
      headers: { 'x-admin-key': 'route-admin-key' },
      payload: { action: 'destroy_everything' },
    });
    expect(res.statusCode).toBe(400);
  });
});
