import {
  DEFAULT_TACTICS,
  simulate,
  type EngineConfig,
  type FightLog,
  type FighterInput,
  type FightStyle,
  type Tactics,
  type TraitId,
} from '@mma-league/engine';
import type { BracketRow, Repo, TournamentRow } from './repo.js';
import type { EngineVersion } from './engineConfigService.js';
import type { Storage } from './storage.js';
import { TRAIT_KEYS } from '../domain/stats.js';
import { updateRatings } from './eloService.js';
import { FINAL_MULT, PLAYOFF_ROUND_MULT } from '../domain/elo.js';
import { bracketRounds } from '../domain/bracket.js';
import { hashSeed } from '../domain/character.js';
import { clampFormForFight } from '../domain/fatigue.js';

/**
 * Fight execution (docs/roadmap.md stage 2): builds fighter inputs from real
 * server-side stats, runs the deterministic engine, persists the fight row
 * (stats_snapshot + engine_seed are server-only), stores the event log via
 * the Storage port and updates ratings. Determinism: the seed is
 * f(season, round, pair) — the same inputs always reproduce the same fight.
 */

export interface FightRunnerDeps {
  storage: Storage;
  /** Soft currency per tournament win (ledger reason 1). */
  winRewardSoft: number;
  /** Title-fight reward multiplier (docs/vision.md 1.3). */
  titleFightRewardMult: number;
}

export interface SimulatedFight {
  fightId: number;
  log: FightLog;
  /** 1 = fighterA won, 0 = fighterB won, 0.5 = draw. */
  scoreA: number;
  winnerId: number;
  eventsUrl: string;
}

export function fightSeed(season: number, round: number, matchSlot: number, salt: string): number {
  return hashSeed(`season:${season}:round:${round}:pair:${matchSlot}:${salt}`);
}

function styleKeyToEngine(style: number): FightStyle {
  return style === 1 ? 'striker' : style === 2 ? 'wrestler' : 'balanced';
}

async function buildFighterInput(
  repo: Repo,
  playerId: number,
  todayIso: string,
): Promise<{ input: FighterInput; playerId: number }> {
  const player = await repo.findPlayerById(playerId);
  if (!player) throw new Error(`fighter ${playerId} not found`);
  const statsRow = await repo.getStats(playerId);
  if (!statsRow) throw new Error(`stats for fighter ${playerId} not found`);
  const fatigueState = await repo.getFatigueState(playerId);
  const injuredToday = fatigueState.injury_until !== null && todayIso <= fatigueState.injury_until;
  return {
    playerId,
    input: {
      name: player.name,
      // StatBlock is Record<StatKey, number>; the DB stores the same keys.
      stats: statsRow.stats as unknown as FighterInput['stats'],
      traits: player.traits
        .map((id) => TRAIT_KEYS[id - 1])
        .filter((t): t is TraitId => typeof t === 'string'),
      style: styleKeyToEngine(player.style),
      form: clampFormForFight(player.form, injuredToday),
    },
  };
}

function normalizeTactics(raw: unknown): Tactics {
  if (!raw || typeof raw !== 'object') return DEFAULT_TACTICS;
  const t = raw as Record<string, unknown>;
  const num = (v: unknown, fallback: number): number =>
    typeof v === 'number' && v >= 0 && v <= 1 ? v : fallback;
  return {
    td_frequency: num(t.td_frequency, DEFAULT_TACTICS.td_frequency),
    clinch_frequency: num(t.clinch_frequency, DEFAULT_TACTICS.clinch_frequency),
    pressure: num(t.pressure, DEFAULT_TACTICS.pressure),
    sub_hunt: num(t.sub_hunt, DEFAULT_TACTICS.sub_hunt),
    defensive: num(t.defensive, DEFAULT_TACTICS.defensive),
    ...(t.round_plan && typeof t.round_plan === 'object' ? { round_plan: t.round_plan as Tactics['round_plan'] } : {}),
  };
}

/** Elo multiplier: ×1.5 final, ×1.25 other playoff rounds (docs/balance.md 4.7). */
export function eloMultiplierForRound(round: number, totalRounds: number): number {
  if (round === totalRounds) return FINAL_MULT;
  return PLAYOFF_ROUND_MULT;
}

/** Simulate one bracket match and persist everything the docs require. */
export async function runBracketFight(
  repo: Repo,
  engine: EngineVersion,
  tournament: TournamentRow,
  bracket: BracketRow,
  deps: FightRunnerDeps,
  opts: { isTitleFight?: boolean; roundsOverride?: number } = {},
): Promise<SimulatedFight> {
  if (bracket.player_a === null || bracket.player_b === null) {
    throw new Error('cannot simulate a BYE match');
  }
  const seed = fightSeed(tournament.season, bracket.round, bracket.match_slot, String(engine.config.engine_version));
  const todayIso = new Date().toISOString().slice(0, 10);
  const a = await buildFighterInput(repo, bracket.player_a, todayIso);
  const b = await buildFighterInput(repo, bracket.player_b, todayIso);
  const regA = (await repo.listRegistrations(tournament.id)).find((r) => r.player_id === a.playerId);
  const regB = (await repo.listRegistrations(tournament.id)).find((r) => r.player_id === b.playerId);
  const tacticsA = normalizeTactics(regA?.tactics);
  const tacticsB = normalizeTactics(regB?.tactics);

  // Title fights go 5 rounds (docs/tech-stack.md 2.3).
  const config: EngineConfig = opts.isTitleFight
    ? { ...engine.config, rounds: opts.roundsOverride ?? 5 }
    : engine.config;

  const log = simulate(a.input, b.input, tacticsA, tacticsB, seed, config);

  // Engine DRAW is possible on a perfect scorecard tie; the grid still needs
  // a winner — a deterministic coin from the same seed advances fighter A.
  const draw = log.result.winner === 'DRAW';
  const aWins = log.result.winner === 'A' || (draw && seed % 2 === 0);
  const winnerId = aWins ? a.playerId : b.playerId;

  const eventsKey = `fights/t${tournament.id}-r${bracket.round}-m${bracket.match_slot}.json`;
  const eventsUrl = await deps.storage.put(eventsKey, JSON.stringify(log.events));

  // Everything derived from one bout commits atomically: fight row, bracket
  // winner, both ratings, the win reward. The seed/snapshot are server-only.
  const result = await repo.transaction(async (tx) => {
    const fightId = await tx.insertFight({
      tournament_id: tournament.id,
      bracket_id: bracket.id,
      fighter_a: a.playerId,
      fighter_b: b.playerId,
      stats_snapshot: { a: a.input, b: b.input }, // server-only, never exposed via API
      tactics_snapshot: { a: tacticsA, b: tacticsB },
      engine_version: engine.version,
      engine_seed: seed,
      result: { ...log.result, stats: log.stats, is_title_fight: opts.isTitleFight ?? false },
      events_url: eventsUrl,
    });

    await tx.updateBracketWinner(bracket.id, winnerId, 1, fightId);

    // Rating update (mechanics from stage 1) with the playoff/final multiplier.
    await updateRatings(tx, {
      fightId,
      fighterA: a.playerId,
      fighterB: b.playerId,
      scoreA: draw ? 0.5 : aWins ? 1 : 0,
      multiplier: eloMultiplierForRound(bracket.round, bracketRounds(tournament.bracket_size ?? 16)),
    });

    // Win reward through the ledger (reason 1 = win_reward).
    const mult = (opts.isTitleFight ? deps.titleFightRewardMult : 1) *
      (bracket.round === bracketRounds(tournament.bracket_size ?? 16) ? 1.5 : 1);
    const reward = Math.round(deps.winRewardSoft * mult);
    if (reward > 0) {
      await tx.applyLedgerChange(winnerId, 1, reward, 1, fightId);
    }
    return fightId;
  });

  return {
    fightId: result,
    log,
    scoreA: draw ? 0.5 : aWins ? 1 : 0,
    winnerId,
    eventsUrl,
  };
}
