import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { FsStorage } from '../../src/service/storage.js';
import { register } from '../../src/service/authService.js';
import { createCharacter } from '../../src/service/playerService.js';
import {
  registerForTournament,
  ensureSeasonTournament,
  tournamentDetailView,
  STATE_FINISHED,
} from '../../src/service/tournamentService.js';
import { closeRegistrationAndSeed } from '../../src/service/bracketService.js';
import { adminForcePhase, type SchedulerDeps } from '../../src/service/schedulerService.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Full season cycle on the service level (docs/roadmap.md stage 2):
 * registration -> grid 128 with bots -> 7 rounds -> champion + belt ->
 * next season with the champion seeded and the title fight marked.
 * Dates are synthetic; the calendar rules of vision 1.3 are exercised
 * through them.
 */

const cfg: AppConfig = loadConfig({
  RNG_SALT: 'season-test-salt',
  JWT_SECRET: 'season-test-secret',
  ADMIN_KEY: 'test-admin-key',
  WIN_REWARD_SOFT: '100',
});

let repo: MemoryRepo;
let storage: FsStorage;
let deps: SchedulerDeps;
let humanUserId: number;
let season1Champion: number | undefined;
const season1 = 2026 * 12 + 6; // July 2026
const season2 = 2026 * 12 + 7; // August 2026

function at(season: number, day: number, hour = 12): Date {
  const d = new Date(seasonStart(season));
  d.setUTCDate(day);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
}

function seasonStart(season: number): Date {
  return new Date(Date.UTC(Math.floor(season / 12), season % 12, 1));
}

/** Solid-but-fair stat block (like a trained beginner), used for entrants. */
const MID_STATS: Record<string, number> = {
  punch_power: 30,
  punch_acc: 30,
  kicks: 28,
  clinch: 27,
  td: 27,
  td_def: 28,
  sub: 22,
  sub_def: 24,
  wrestling: 28,
  gnp: 25,
  endurance: 32,
  speed: 32,
  chin: 30,
};

beforeAll(async () => {
  repo = new MemoryRepo();
  storage = new FsStorage(join(tmpdir(), `mma-season-test-${process.pid}-${Date.now()}`));
  deps = { repo, config: cfg, storage, redis: null };

  // One human player registers through the public flow.
  const reg = await register(repo, cfg, { device_id: 'season-dev' });
  humanUserId = reg.userId;
  await createCharacter(repo, cfg, humanUserId, {
    name: `Season Human ${season1}`,
    background: 'boxing',
    traits: ['iron_chin'],
    allocation: { speed: 5, chin: 5 },
    style: 'striker',
  });
});

afterAll(async () => {
  // FsStorage keeps only temp files; nothing to close explicitly.
});

describe('season cycle: registration -> 128 grid -> 7 rounds -> champion', () => {
  it('runs the full first season', async () => {
    // --- registration window (day 15: open) ---
    await ensureSeasonTournament(repo, at(season1, 15));
    const t1 = await repo.findTournamentBySeason(season1);
    expect(t1!.state).toBe(1); // registration

    const regRes = await registerForTournament(repo, humanUserId, at(season1, 15));
    expect(regRes.registered).toBe(true);

    // Second registration is idempotent.
    const again = await registerForTournament(repo, humanUserId, at(season1, 16));
    expect(again.registered).toBe(false);

    // 100 more entrants (bot-backed "human-like" players) to force a 128 grid.
    for (let i = 0; i < 100; i++) {
      const botId = await repo.insertBotPlayer({
        name: `Entrant ${season1}-${i}`,
        weight_class: 1,
        style: ((i % 3) + 1),
        background: ((i % 7) + 1),
        traits: [],
        mmr: 1000 + (i % 100),
        form: 100,
      });
      const stats = { ...MID_STATS };
      // Slight spread so seeding buckets are non-trivial.
      stats.punch_power += i % 5;
      stats.wrestling += (i * 3) % 5;
      await repo.insertPlayerStats(botId, stats, stats);
      await repo.registerPlayer(t1!.id, botId, {}, 1000 + (i % 100));
    }

    // --- tactics window: change before the deadline (day 24) ---
    await closeRegistrationAndSeed(repo, t1!, cfg.rngSalt);
    const t1b = await repo.findTournamentBySeason(season1);
    expect(t1b!.bracket_size).toBe(128);
    expect(t1b!.state).toBe(2); // locked
    const regs = await repo.listRegistrations(t1!.id);
    expect(regs.length).toBe(101);
    const round1 = await repo.listBrackets(t1!.id, 1);
    expect(round1).toHaveLength(64);
    expect(round1.every((b) => b.player_a !== null && b.player_b !== null)).toBe(true);

    // --- day 25: the scheduler starts the season and runs round 1 ---
    const tick1 = await adminForcePhase(deps, at(season1, 25), 'tick');
    expect(tick1.actions).toContain('round_1');
    // Idempotent: re-running the same day does not simulate round 1 twice.
    const tick1b = await adminForcePhase(deps, at(season1, 25), 'tick');
    expect(tick1b.actions).not.toContain('round_1');

    // --- the remaining rounds, then awards ---
    const finish = await adminForcePhase(deps, at(season1, 28), 'finish');
    for (let r = 2; r <= 7; r++) expect(finish.actions).toContain(`round_${r}`);

    const t1c = await repo.findTournamentBySeason(season1);
    expect(t1c!.state).toBe(STATE_FINISHED);
    expect(t1c!.champion_player_id).not.toBeNull();
    const championId = t1c!.champion_player_id!;

    // Belt and hall of fame (vision 1.3).
    const champRow = await repo.findChampionshipBySeason(season1);
    expect(champRow!.player_id).toBe(championId);
    expect(champRow!.defenses).toBe(0);

    // Hall of fame archive in the tournament view: the freshly crowned
    // champion of the current season is already a row.
    const championPlayer = await repo.findPlayerById(championId);
    const view = await tournamentDetailView(repo, humanUserId, at(season1, 28));
    expect(view.champions_history).toHaveLength(1);
    expect(view.champions_history[0]).toEqual({
      season_id: season1,
      player_id: championId,
      name: championPlayer!.name,
      defenses: 0,
    });
    // No hidden characteristics leak into the archive.
    expect(Object.keys(view.champions_history[0]!).sort()).toEqual(
      ['defenses', 'name', 'player_id', 'season_id'],
    );
    // The champion won all 7 rounds of the 128 grid.
    expect(await repo.countWinsInTournament(t1!.id, championId)).toBe(7);
    // Exactly 127 bouts were simulated and stored.
    expect(await repo.countFightsOfPlayer(championId)).toBe(7);

    // Ratings moved for every bout (2 elo history rows per fight).
    expect(repo.eloHistory.length).toBe(2 * 127);
    // The champion received win rewards through the ledger (7 x 100).
    const championLedger = repo.ledger.filter(
      (e) => e.player_id === championId && e.reason === 1,
    );
    expect(championLedger).toHaveLength(7);

    // Functional notifications reached the human participant.
    const humanNotifications = await repo.listNotifications(humanUserId, 100);
    const fightResults = humanNotifications.filter((n) => n.type === 'fight_result');
    expect(fightResults.length).toBeGreaterThanOrEqual(1);

    // Fixed notification payload schema (domain/notifications.ts).
    for (const n of fightResults) {
      expect(Object.keys(n.payload as object).sort()).toEqual(
        ['fight_id', 'method', 'opponent', 'outcome'],
      );
      const p = n.payload as { fight_id: number; opponent: string; outcome: string; method: string };
      expect(p.fight_id).toBeGreaterThan(0);
      expect(typeof p.opponent).toBe('string');
      expect(['win', 'loss', 'draw']).toContain(p.outcome);
      expect(['ko', 'tko', 'sub', 'decision']).toContain(p.method);
    }
    const bracketCreated = humanNotifications.find((n) => n.type === 'bracket_created');
    expect(bracketCreated).toBeDefined();
    expect(bracketCreated!.payload).toEqual({ bracket_size: 128, rounds: 7 });
    const finished = humanNotifications.find((n) => n.type === 'tournament_finished');
    expect(finished).toBeDefined();
    const finishedPayload = finished!.payload as { champion: string; place?: number };
    expect(typeof finishedPayload.champion).toBe('string');
    expect(finishedPayload.champion.length).toBeGreaterThan(0);
    // The human lost somewhere in the 128 grid: place is the top of the
    // eliminated bucket (128 / 2^round + 1), i.e. 65..2.
    expect(finishedPayload.place).toBeGreaterThan(1);
    expect(finishedPayload.place).toBeLessThanOrEqual(65);
    // Every fight log is in storage and parseable.
    const fights = await repo.listBrackets(t1!.id, 7);
    expect(fights).toHaveLength(1); // the final
    const finalFight = await repo.findFightById(fights[0]!.fight_id!);
    expect(finalFight).not.toBeNull();
    const log = JSON.parse(await storage.get(finalFight!.events_url!));
    expect(Array.isArray(log)).toBe(true);
    expect(log.length).toBeGreaterThan(0);
    // Contract addition: every stored event carries cumulative public
    // hp/st for the replay UI — and nothing beyond public fight numbers.
    for (const event of log) {
      for (const key of ['hp_a', 'hp_b', 'st_a', 'st_b']) {
        const value = event[key];
        expect(value, `${key}`).toBeGreaterThanOrEqual(0);
        expect(value, `${key}`).toBeLessThanOrEqual(100);
      }
    }
    const logText = JSON.stringify(log).toLowerCase();
    for (const forbidden of ['punch_power', 'wrestling', 'endurance', 'potential', '"form"', '"fatigue"']) {
      expect(logText).not.toContain(forbidden);
    }
    // Vitals units are unified across the whole wire: fights.result carries
    // the same 0..100 scale as the events (no 0..1 fraction anywhere).
    const result = finalFight!.result as {
      hp_a: number; hp_b: number; stamina_a: number; stamina_b: number;
    };
    for (const [key, value] of Object.entries({
      hp_a: result.hp_a, hp_b: result.hp_b,
      stamina_a: result.stamina_a, stamina_b: result.stamina_b,
    })) {
      expect(value, `result ${key}`).toBeGreaterThanOrEqual(0);
      expect(value, `result ${key}`).toBeLessThanOrEqual(100);
    }

    season1Champion = championId;
  });

  it('next season seeds the champion and marks the title fight', async () => {
    const championId = season1Champion!;
    expect(championId).toBeDefined();

    // --- season 2 opens; nobody registers manually ---
    await ensureSeasonTournament(repo, at(season2, 15));
    const t2 = await repo.findTournamentBySeason(season2);
    expect(t2).not.toBeNull();

    await closeRegistrationAndSeed(repo, t2!, cfg.rngSalt);
    // The reigning champion was seeded into the grid automatically.
    const regs = await repo.listRegistrations(t2!.id);
    expect(regs.some((r) => r.player_id === championId)).toBe(true);
    expect(t2!.bracket_size).toBe(16);

    await adminForcePhase(deps, at(season2, 28), 'finish');
    const t2b = await repo.findTournamentBySeason(season2);
    expect(t2b!.state).toBe(STATE_FINISHED);
    expect(t2b!.champion_player_id).not.toBeNull();

    // Exactly one belt for season 2; defenses incremented iff the same
    // champion defended the title in the final.
    const season2Champ = await repo.findChampionshipBySeason(season2);
    expect(season2Champ).not.toBeNull();
    const season1Champ = await repo.findChampionshipBySeason(season1);
    if (season2Champ!.player_id === championId) {
      expect(season1Champ!.defenses).toBe(1);
    } else {
      expect(season1Champ!.defenses).toBe(0);
    }

    // The final was marked a title fight exactly when the reigning
    // champion took part in it.
    const finalBrackets = await repo.listBrackets(t2!.id, 4);
    const finalBracket = finalBrackets[0]!;
    const finalFight = await repo.findFightById(finalBracket.fight_id!);
    const championInFinal =
      finalBracket.player_a === championId || finalBracket.player_b === championId;
    expect(finalBracket.is_title_fight).toBe(championInFinal);
    expect((finalFight!.result as Record<string, unknown>).is_title_fight).toBe(championInFinal);

    // Title-fight reward multiplier: the champion's win reward in the final
    // is 100 x 1.5 = 150 when the champion defended.
    if (championInFinal && finalBracket.winner_id === championId) {
      const lastReward = repo.ledger.filter(
        (e) => e.player_id === championId && e.reason === 1,
      ).at(-1)!;
      expect(lastReward.delta).toBe(150);
    }
  });
});
