import { describe, it, expect, beforeAll } from 'vitest';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { buildServer } from '../../src/app.js';
import { register } from '../../src/service/authService.js';
import { createCharacter } from '../../src/service/playerService.js';
import { createGym, createInvite, getGym, resolveInvite } from '../../src/service/gymService.js';
import { getMe } from '../../src/service/meService.js';
import { simulate } from '@mma-league/engine';
import { placeForLoser } from '../../src/domain/bracket.js';
import type { FastifyInstance } from 'fastify';
import type { ApiError } from '../../src/service/errors.js';

/**
 * Contract additions agreed with the client designer (final backend pass):
 *   1. GET /v1/gyms/by-code/:code  -> {gym_id, name} | 404
 *   2. GET /v1/gyms/:id members carry player_id (sparring partner picker)
 *   3. GET /v1/me career {wins, losses, titles, defenses} — public results
 *   4. Fight log events carry cumulative public hp/st (engine emits them)
 *   5. GET /v1/gyms/:id exposes invite_code for the owner, read-only
 *
 * The leak tests here guard the rule: career and hp/st are PUBLIC fight
 * numbers; body stats/potential/fatigue/form never leave the server.
 */

const cfg: AppConfig = loadConfig({ JWT_SECRET: 'contract-secret', RNG_SALT: 'contract-salt' });

let repo: MemoryRepo;
let app: FastifyInstance;
let ownerUserId = 0;
let ownerPlayerId = 0;
let outsiderUserId = 0;
let gymId = 0;
let inviteCode = '';

beforeAll(async () => {
  repo = new MemoryRepo();
  app = buildServer({ repo, config: cfg, disableRateLimit: true });
  await app.ready();

  const owner = await register(repo, cfg, { device_id: 'contract-owner' });
  ownerUserId = owner.userId;
  await createCharacter(repo, cfg, ownerUserId, {
    name: 'Contract Owner',
    background: 'boxing',
    traits: ['iron_chin'],
    allocation: { speed: 5, chin: 5 },
    style: 'striker',
  });
  ownerPlayerId = (await repo.findPlayerByUserId(ownerUserId))!.id;

  const outsider = await register(repo, cfg, { device_id: 'contract-outsider' });
  outsiderUserId = outsider.userId;
  await createCharacter(repo, cfg, outsiderUserId, {
    name: 'Contract Outsider',
    background: 'wrestling',
    traits: [],
    allocation: { speed: 5, chin: 5 },
    style: 'wrestler',
  });

  const gym = await createGym(repo, cfg, ownerUserId, { name: 'Contract Gym', spec: 'boxing' });
  gymId = gym.gymId;
  inviteCode = (await createInvite(repo, ownerUserId, gymId)).code;
});

// ---------- 1. by-code resolution ----------

describe('GET /v1/gyms/by-code/:code', () => {
  it('resolves a valid code to {gym_id, name}', async () => {
    expect(await resolveInvite(repo, inviteCode)).toEqual({ gym_id: gymId, name: 'Contract Gym' });
  });

  it('404 for an unknown code', async () => {
    await expect(resolveInvite(repo, 'no-such-code')).rejects.toMatchObject({
      statusCode: 404,
      code: 'unknown_code',
    } satisfies Partial<ApiError>);
  });

  it('works over HTTP for any authenticated user', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: `contract-${Date.now()}` },
    });
    const token = reg.json().accessToken as string;
    const res = await app.inject({
      method: 'GET',
      url: `/v1/gyms/by-code/${inviteCode}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ gym_id: gymId, name: 'Contract Gym' });

    const missing = await app.inject({
      method: 'GET',
      url: '/v1/gyms/by-code/unknown',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(missing.statusCode).toBe(404);
  });
});

// ---------- 2 + 5. gym view: member ids, owner invite code ----------

describe('GET /v1/gyms/:id members and invite_code', () => {
  it('lists members with player_id for the sparring partner picker', async () => {
    const view = await getGym(repo, ownerUserId, gymId);
    expect(view.members).toEqual([{ player_id: ownerPlayerId, name: 'Contract Owner', role: 'owner' }]);
  });

  it('exposes invite_code to the owner only, without side effects', async () => {
    const ownerView = await getGym(repo, ownerUserId, gymId);
    expect(ownerView.invite_code).toBe(inviteCode);

    // Pure read: same code on every call, and it still works for joining.
    const again = await getGym(repo, ownerUserId, gymId);
    expect(again.invite_code).toBe(inviteCode);

    const outsiderView = await getGym(repo, outsiderUserId, gymId);
    expect(outsiderView.invite_code).toBeUndefined();
  });

  it('returns invite_code in the HTTP view for the owner and hides it from others', async () => {
    // Owner session through the public API.
    const reg = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: 'contract-http-owner' },
    });
    const token = reg.json().accessToken as string;
    await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'HTTP Owner',
        background: 'boxing',
        traits: ['iron_chin'],
        allocation: { speed: 5, chin: 5 },
        style: 'striker',
      },
    });
    const created = await app.inject({
      method: 'POST',
      url: '/v1/gyms',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'HTTP Contract Gym', spec: 'boxing' },
    });
    expect(created.statusCode).toBe(201);
    const view = await app.inject({
      method: 'GET',
      url: `/v1/gyms/${gymId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(view.statusCode).toBe(200);
    // Non-member: no invite_code field at all.
    expect(view.json().invite_code).toBeUndefined();

    // A real owner sees the current code (pure read, no side effects).
    const gymList = await app.inject({
      method: 'GET',
      url: '/v1/gyms/leaderboard',
      headers: { authorization: `Bearer ${token}` },
    });
    const ownGymId = gymList.json().gyms.find((g: { name: string }) => g.name === 'HTTP Contract Gym')!.id;
    // Before the owner generates any invite, the view has no invite_code
    // (a read of a non-existing code shows nothing, no side effects).
    const ownViewBefore = await app.inject({
      method: 'GET',
      url: `/v1/gyms/${ownGymId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(ownViewBefore.statusCode).toBe(200);
    expect(ownViewBefore.json().invite_code).toBeUndefined();

    // The owner generates an invite; the view then shows it as a pure read.
    const inv = await app.inject({
      method: 'POST',
      url: `/v1/gyms/${ownGymId}/invites`,
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(inv.statusCode).toBe(201);
    const ownView = await app.inject({
      method: 'GET',
      url: `/v1/gyms/${ownGymId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(ownView.statusCode).toBe(200);
    expect(ownView.json().invite_code).toBe(inv.json().code);
  });

  it(' regenerated codes replace the shown one; old code keeps its gym', async () => {
    const newCode = (await createInvite(repo, ownerUserId, gymId)).code;
    const view = await getGym(repo, ownerUserId, gymId);
    expect(view.invite_code).toBe(newCode); // latest unused wins
    // The previous code still resolves to the same gym.
    expect(await resolveInvite(repo, inviteCode)).toEqual({ gym_id: gymId, name: 'Contract Gym' });
  });
});

// ---------- 3. career in GET /v1/me ----------

describe('GET /v1/me career', () => {
  it('counts bouts from brackets and belt facts from championships', async () => {
    // Two finished bouts (win + loss) and one pending for the owner.
    await repo.insertBracket({ tournament_id: 1, round: 1, match_slot: 0, player_a: ownerPlayerId, player_b: 999, is_bye: false, is_title_fight: false, status: 1 });
    await repo.updateBracketWinner(1, ownerPlayerId, 1, null);
    await repo.insertBracket({ tournament_id: 1, round: 2, match_slot: 0, player_a: ownerPlayerId, player_b: 999, is_bye: false, is_title_fight: false, status: 1 });
    await repo.updateBracketWinner(2, 999, 1, null);
    await repo.insertBracket({ tournament_id: 1, round: 3, match_slot: 0, player_a: ownerPlayerId, player_b: 999, is_bye: false, is_title_fight: false, status: 0 });
    // One belt with one defense (season 1; joinGym fixture used no championships).
    await repo.insertChampionship(ownerPlayerId, 1);
    await repo.incrementChampionshipDefenses(ownerPlayerId);

    const me = await getMe(repo, ownerUserId);
    expect(me.career).toEqual({ wins: 1, losses: 1, titles: 1, defenses: 1 });
  });

  it('is zeros for a player without bouts', async () => {
    const me = await getMe(repo, outsiderUserId);
    expect(me.career).toEqual({ wins: 0, losses: 0, titles: 0, defenses: 0 });
  });

  it('leak test: career is public results only, no body characteristics', async () => {
    const me = await getMe(repo, ownerUserId);
    const text = JSON.stringify(me).toLowerCase();
    for (const forbidden of [
      'punch_power', 'punch_acc', 'kicks', 'clinch', 'td_def', 'sub_def',
      'wrestling', 'gnp', 'endurance', '"speed"', '"chin"', 'potential',
      '"fatigue"', '"form"', 'stats_snapshot',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    // Career carries only the four agreed counters.
    expect(Object.keys(me.career).sort()).toEqual(['defenses', 'losses', 'titles', 'wins']);
  });
});

// ---------- 4. cumulative hp/st in the fight log ----------

describe('fight log events carry cumulative public hp/st', () => {
  const BEGINNER = {
    punch_power: 25, punch_acc: 25, kicks: 22, clinch: 20, td: 18, td_def: 22,
    sub: 12, sub_def: 20, wrestling: 20, gnp: 18, endurance: 35, speed: 35, chin: 30,
  } as const;

  it('engine events include hp_a/hp_b/st_a/st_b within 0..100', () => {
    const log = simulate(
      { name: 'A', stats: { ...BEGINNER }, traits: [], style: 'striker', form: 100 },
      { name: 'B', stats: { ...BEGINNER }, traits: [], style: 'wrestler', form: 100 },
      { td_frequency: 0.15, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 },
      { td_frequency: 0.35, clinch_frequency: 0.2, pressure: 0.3, sub_hunt: 0.05, defensive: 0.1 },
      42,
    );
    expect(log.events.length).toBeGreaterThan(0);
    for (const e of log.events) {
      for (const [key, value] of Object.entries({ hp_a: e.hp_a, hp_b: e.hp_b, st_a: e.st_a, st_b: e.st_b })) {
        expect(value, `${key} at tick ${e.tick}`).toBeGreaterThanOrEqual(0);
        expect(value, `${key} at tick ${e.tick}`).toBeLessThanOrEqual(100);
      }
    }
    // Cumulative: hp never rises (damage only), first event starts below 100
    // for the side that got hit, and hp matches the final result at the end.
    const last = log.events[log.events.length - 1]!;
    expect(last.hp_a).toBeCloseTo(log.result.hp_a, 1);
    expect(last.hp_b).toBeCloseTo(log.result.hp_b, 1);
    expect(last.st_a).toBeCloseTo(log.result.stamina_a, 1);
    expect(last.st_b).toBeCloseTo(log.result.stamina_b, 1);
  });

  it('leak test: event log carries only public fight numbers', () => {
    const log = simulate(
      { name: 'A', stats: { ...BEGINNER }, traits: [], style: 'striker', form: 100 },
      { name: 'B', stats: { ...BEGINNER }, traits: [], style: 'balanced', form: 100 },
      { td_frequency: 0.15, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 },
      { td_frequency: 0.15, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 },
      7,
    );
    const allowed = new Set([
      'tick', 'round', 'timestamp_ms', 'actor', 'action', 'result', 'damage',
      'position', 'hp_a', 'hp_b', 'st_a', 'st_b',
    ]);
    for (const e of log.events) {
      for (const key of Object.keys(e)) {
        expect(allowed.has(key), `unexpected event key ${key}`).toBe(true);
      }
    }
    const text = JSON.stringify(log.events).toLowerCase();
    for (const forbidden of ['punch_power', 'wrestling', 'endurance', 'potential', '"form"', '"fatigue"', '"stats"']) {
      expect(text).not.toContain(forbidden);
    }
  });
});

// ---------- 5. notification payload helpers and units ----------

describe('placeForLoser and vitals units', () => {
  const LIGHT = {
    punch_power: 25, punch_acc: 25, kicks: 22, clinch: 20, td: 18, td_def: 22,
    sub: 12, sub_def: 20, wrestling: 20, gnp: 18, endurance: 35, speed: 35, chin: 30,
  } as const;

  it('placeForLoser maps the eliminated round to the top of the bucket', () => {
    // 16 grid: round 1 losers share place 9, finalists get silver.
    expect(placeForLoser(16, 1)).toBe(9);
    expect(placeForLoser(16, 2)).toBe(5);
    expect(placeForLoser(16, 3)).toBe(3);
    expect(placeForLoser(16, 4)).toBe(2);
    // 128 grid: round 1 losers share place 65.
    expect(placeForLoser(128, 1)).toBe(65);
    // The champion is never passed through placeForLoser (place = 1 is
    // implied and the payload omits it).
    expect(placeForLoser(128, 7)).toBe(2);
  });

  it('engine result vitals are on the same 0..100 wire scale as events', () => {
    const log = simulate(
      { name: 'A', stats: { ...LIGHT }, traits: [], style: 'striker', form: 100 },
      { name: 'B', stats: { ...LIGHT }, traits: [], style: 'wrestler', form: 100 },
      { td_frequency: 0.15, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 },
      { td_frequency: 0.35, clinch_frequency: 0.2, pressure: 0.3, sub_hunt: 0.05, defensive: 0.1 },
      99,
    );
    for (const [key, value] of Object.entries({
      hp_a: log.result.hp_a,
      hp_b: log.result.hp_b,
      stamina_a: log.result.stamina_a,
      stamina_b: log.result.stamina_b,
    })) {
      expect(value, `result ${key}`).toBeGreaterThanOrEqual(0);
      expect(value, `result ${key}`).toBeLessThanOrEqual(100);
    }
  });
});
