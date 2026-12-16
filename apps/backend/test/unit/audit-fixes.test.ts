import { describe, it, expect, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { buildServer } from '../../src/app.js';
import { register } from '../../src/service/authService.js';
import { createCharacter } from '../../src/service/playerService.js';
import {
  registerForTournament,
  ensureSeasonTournament,
  setTournamentTactics,
  tournamentDetailView,
} from '../../src/service/tournamentService.js';
import { closeRegistrationAndSeed } from '../../src/service/bracketService.js';
import { adminForcePhase, type SchedulerDeps } from '../../src/service/schedulerService.js';
import { nextPowerOfTwo } from '../../src/domain/bots.js';
import { getEngineConfigForTournament } from '../../src/service/engineConfigService.js';
import { winsLeaderboard, championsLeaderboard } from '../../src/service/meService.js';
import { ApiError } from '../../src/service/errors.js';
import { DEFAULT_ENGINE_CONFIG } from '@mma-league/engine';

/**
 * External-audit findings: bracket overflow must fail loudly, the engine
 * version is pinned per season at grid time, tactics are one-shot, and the
 * wins/champions leaderboards are real. Public numbers only everywhere.
 */

const cfg: AppConfig = loadConfig({
  RNG_SALT: 'audit-salt',
  JWT_SECRET: 'audit-secret',
  ADMIN_KEY: 'audit-admin',
});

function seasonDate(season: number, day: number): Date {
  return new Date(Date.UTC(Math.floor(season / 12), season % 12, day, 12));
}

async function makePlayer(repo: MemoryRepo, device: string, name: string): Promise<number> {
  const reg = await register(repo, cfg, { device_id: device });
  await createCharacter(repo, cfg, reg.userId, {
    name,
    background: 'boxing',
    traits: [],
    allocation: { speed: 5, chin: 5 },
    style: 'striker',
  });
  return (await repo.findPlayerByUserId(reg.userId))!.id;
}

describe('M: bracket overflow fails loudly, nobody is lost', () => {
  it('nextPowerOfTwo throws past MAX_BRACKET instead of silently clamping', () => {
    expect(nextPowerOfTwo(1)).toBe(16);
    expect(nextPowerOfTwo(128)).toBe(128);
    expect(() => nextPowerOfTwo(129)).toThrow(/bracket_overflow/);
    expect(() => nextPowerOfTwo(200)).toThrow(/bracket_overflow/);
  });

  for (const entrants of [130, 200]) {
    it(`close with ${entrants} humans -> 409 bracket_overflow, all registrations kept`, async () => {
      const repo = new MemoryRepo();
      const season = 2026 * 12 + 6;
      await ensureSeasonTournament(repo, seasonDate(season, 10));
      const tournament = (await repo.findTournamentBySeason(season))!;
      for (let i = 0; i < entrants; i++) {
        const botId = await repo.insertBotPlayer({
          name: `Overflow ${i}`,
          weight_class: 1,
          style: 1,
          background: 1,
          traits: [],
          mmr: 1000,
          form: 100,
        });
        await repo.registerPlayer(tournament.id, botId, {}, 1000);
      }
      expect(await repo.countRegistrations(tournament.id)).toBe(entrants);

      let caught: unknown;
      try {
        await closeRegistrationAndSeed(repo, tournament, cfg.rngSalt);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      const apiError = caught as ApiError;
      expect(apiError.statusCode).toBe(409);
      expect(apiError.code).toBe('bracket_overflow');
      // Not a single entrant lost, nothing seeded.
      expect(await repo.countRegistrations(tournament.id)).toBe(entrants);
      expect(await repo.listBrackets(tournament.id, 1)).toHaveLength(0);
      expect((await repo.findTournamentBySeason(season))!.bracket_size).toBeNull();
    });
  }
});

describe('S2: engine version pinned per season at grid time', () => {
  it('a mid-season version switch does not affect the running season', async () => {
    const repo = new MemoryRepo();
    const storage = { put: async () => 'k', get: async () => '[]' } as never;
    const deps: SchedulerDeps = { repo, config: cfg, storage, redis: null };
    const season = 2026 * 12 + 8;

    // Two real humans so round 1 has a real bout (not a BYE).
    const a = await makePlayer(repo, 'snap-a', 'Snap A');
    const b = await makePlayer(repo, 'snap-b', 'Snap B');
    await ensureSeasonTournament(repo, seasonDate(season, 10));
    const tournament = (await repo.findTournamentBySeason(season))!;
    await repo.registerPlayer(tournament.id, a, {}, 1000);
    await repo.registerPlayer(tournament.id, b, {}, 1000);
    await closeRegistrationAndSeed(repo, tournament, cfg.rngSalt);

    // The close pinned the active version (1) in the journal.
    const pinned = await getEngineConfigForTournament(repo, tournament.id);
    expect(pinned.version).toBe(1);

    // Mid-season: a new engine version becomes active.
    await repo.ensureEngineVersion(2, { ...DEFAULT_ENGINE_CONFIG, rounds: 3 });

    // The running season still fights on the pinned version...
    expect((await getEngineConfigForTournament(repo, tournament.id)).version).toBe(1);
    await adminForcePhase(deps, seasonDate(season, 25), 'run_round');
    const fights = [...repo.fights.values()];
    expect(fights.length).toBeGreaterThanOrEqual(1);
    expect(fights.every((f) => f.engine_version === 1)).toBe(true);

    // ...while a fresh season picks the new version up at its own close.
    const season2 = season + 1;
    await ensureSeasonTournament(repo, seasonDate(season2, 10));
    const t2 = (await repo.findTournamentBySeason(season2))!;
    await repo.registerPlayer(t2.id, a, {}, 1000);
    await closeRegistrationAndSeed(repo, t2, cfg.rngSalt);
    expect((await getEngineConfigForTournament(repo, t2.id)).version).toBe(2);
  });
});

describe('S3: tactics strictly once', () => {
  it('my_tactics is null until the explicit choice, then the chosen tactics', async () => {
    const repo = new MemoryRepo();
    const userId = await register(repo, cfg, { device_id: 'tac-view' }).then((r) => r.userId);
    await createCharacter(repo, cfg, userId, {
      name: 'Tac View',
      background: 'boxing',
      traits: [],
      allocation: { speed: 5, chin: 5 },
      style: 'striker',
    });
    const now = seasonDate(2026 * 12 + 6, 15);
    await registerForTournament(repo, userId, now); // default pre-fill only

    // Right after registration the client sees "not chosen yet".
    let view = await tournamentDetailView(repo, userId, now);
    expect(view.my_tactics).toBeNull();

    const tactics = { td_frequency: 0.2, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 };
    await setTournamentTactics(repo, userId, now, tactics);
    view = await tournamentDetailView(repo, userId, now);
    expect(view.my_tactics).toEqual(tactics);

    // The choice is one-shot.
    await expect(setTournamentTactics(repo, userId, now, tactics)).rejects.toMatchObject({
      code: 'tactics_already_set',
    });
  });

  it('the first PUT wins; a second attempt is 409 tactics_already_set', async () => {
    const repo = new MemoryRepo();
    const userId = await register(repo, cfg, { device_id: 'tac-once' }).then((r) => r.userId);
    await createCharacter(repo, cfg, userId, {
      name: 'Tac Once',
      background: 'boxing',
      traits: [],
      allocation: { speed: 5, chin: 5 },
      style: 'striker',
    });
    const now = seasonDate(2026 * 12 + 6, 15);
    await registerForTournament(repo, userId, now); // default pre-fill, no choice yet

    const first = { td_frequency: 0.2, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 };
    await setTournamentTactics(repo, userId, now, first);

    let caught: unknown;
    try {
      await setTournamentTactics(repo, userId, now, { td_frequency: 0.9 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).statusCode).toBe(409);
    expect((caught as ApiError).code).toBe('tactics_already_set');

    // The first submission is intact.
    const tournament = (await repo.findTournamentBySeason(2026 * 12 + 6))!;
    const playerId = (await repo.findPlayerByUserId(userId))!.id;
    const reg = (await repo.listRegistrations(tournament.id)).find((r) => r.player_id === playerId);
    expect(reg!.tactics).toEqual(first);
  });

  it('an explicit tactics payload at registration is already the one choice', async () => {
    const repo = new MemoryRepo();
    const userId = await register(repo, cfg, { device_id: 'tac-reg' }).then((r) => r.userId);
    await createCharacter(repo, cfg, userId, {
      name: 'Tac Reg',
      background: 'boxing',
      traits: [],
      allocation: { speed: 5, chin: 5 },
      style: 'striker',
    });
    const now = seasonDate(2026 * 12 + 6, 15);
    const tactics = { td_frequency: 0.2, clinch_frequency: 0.1, pressure: 0.4, sub_hunt: 0.1, defensive: 0.2 };
    await registerForTournament(repo, userId, now, tactics);

    let caught: unknown;
    try {
      await setTournamentTactics(repo, userId, now, tactics);
    } catch (err) {
      caught = err;
    }
    expect((caught as ApiError).code).toBe('tactics_already_set');
  });
});

describe('M (lead decision): registration hard-stops at MAX_BRACKET', () => {
  it('the 129th entrant gets 409 tournament_full, the roster is untouched', async () => {
    const repo = new MemoryRepo();
    const season = 2026 * 12 + 9;
    await ensureSeasonTournament(repo, seasonDate(season, 10));
    const tournament = (await repo.findTournamentBySeason(season))!;

    // 128 entrants fill the maximum grid.
    for (let i = 0; i < 128; i++) {
      const botId = await repo.insertBotPlayer({
        name: `Full ${i}`,
        weight_class: 1,
        style: 1,
        background: 1,
        traits: [],
        mmr: 1000,
        form: 100,
      });
      await repo.registerPlayer(tournament.id, botId, {}, 1000);
    }

    const userId = await register(repo, cfg, { device_id: 'overflow-129' }).then((r) => r.userId);
    await createCharacter(repo, cfg, userId, {
      name: 'Overflow 129',
      background: 'boxing',
      traits: [],
      allocation: { speed: 5, chin: 5 },
      style: 'striker',
    });

    let caught: unknown;
    try {
      await registerForTournament(repo, userId, seasonDate(season, 15));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).statusCode).toBe(409);
    expect((caught as ApiError).code).toBe('tournament_full');
    expect(await repo.countRegistrations(tournament.id)).toBe(128);
  });
});

describe('S5: wins and champions leaderboards', () => {
  let repo: MemoryRepo;
  let app: FastifyInstance;
  let auth: Record<string, string>;

  beforeAll(async () => {
    repo = new MemoryRepo();
    app = buildServer({ repo, config: cfg, disableRateLimit: true });
    await app.ready();
    const reg = await register(repo, cfg, { device_id: 'lb-auth' });
    auth = { authorization: `Bearer ${app.jwt.sign({ sub: String(reg.userId) })}` };
  });

  it('type=wins counts implemented bouts only (no BYE walkovers)', async () => {
    const t = 1;
    const [p1, p2, p3] = await Promise.all([
      makePlayer(repo, 'lb-1', 'Alpha'),
      makePlayer(repo, 'lb-2', 'Beta'),
      makePlayer(repo, 'lb-3', 'Gamma'),
    ]);
    // Alpha: 2 wins, Beta: 1 win, Gamma: 0. One BYE must not count.
    await repo.insertBracket({ tournament_id: t, round: 1, match_slot: 0, player_a: p1, player_b: p2, is_bye: false, is_title_fight: false, status: 1 });
    await repo.updateBracketWinner(1, p1, 2, null);
    await repo.insertBracket({ tournament_id: t, round: 1, match_slot: 1, player_a: p3, player_b: p1, is_bye: false, is_title_fight: false, status: 1 });
    await repo.updateBracketWinner(2, p1, 2, null);
    await repo.insertBracket({ tournament_id: t, round: 2, match_slot: 0, player_a: p2, player_b: p3, is_bye: false, is_title_fight: false, status: 1 });
    await repo.updateBracketWinner(3, p2, 2, null);
    await repo.insertBracket({ tournament_id: t, round: 1, match_slot: 2, player_a: p3, player_b: null, is_bye: true, is_title_fight: false, status: 1 });
    await repo.updateBracketWinner(4, p3, 2, null);

    const rows = await winsLeaderboard(repo);
    expect(rows[0]).toEqual({ position: 1, player_id: p1, name: 'Alpha', wins: 2 });
    expect(rows[1]!.wins).toBe(1);
    // The BYE walkover is not a win for Gamma.
    expect(rows.find((r) => r.player_id === p3)).toBeUndefined();

    // Route level: public numbers only.
    const res = await app.inject({ method: 'GET', url: '/v1/leaderboards?type=wins', headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.json().rows[0]).toEqual({ position: 1, player_id: p1, name: 'Alpha', wins: 2 });
  });

  it('type=champions lists the hall of fame, newest season first', async () => {
    const p1 = await repo.topPlayersByMmr(1);
    const champ = p1[0]!.player_id;
    await repo.insertChampionship(champ, 2026 * 12 + 5);
    await repo.incrementChampionshipDefenses(champ);
    await repo.insertChampionship(champ + 1, 2026 * 12 + 6);

    const rows = await championsLeaderboard(repo);
    expect(rows[0]!.season).toBe(2026 * 12 + 6);
    expect(rows[1]).toEqual({
      position: 2,
      season: 2026 * 12 + 5,
      player_id: champ,
      name: p1[0]!.name,
      defenses: 1,
    });

    const res = await app.inject({ method: 'GET', url: '/v1/leaderboards?type=champions', headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.json().rows[0]!.season).toBe(2026 * 12 + 6);
  });

  it('unknown leaderboard type is a 400', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/leaderboards?type=nope', headers: auth });
    expect(res.statusCode).toBe(400);
  });
});
