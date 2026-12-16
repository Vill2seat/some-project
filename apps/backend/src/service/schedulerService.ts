import type { Repo, TournamentRow } from './repo.js';
import type { AppConfig } from '../config.js';
import type { Storage } from './storage.js';
import { runBracketFight, type SimulatedFight } from './fightRunner.js';
import { getEngineConfigForTournament } from './engineConfigService.js';
import {
  STATE_FINISHED,
  STATE_LOCKED,
  STATE_REGISTRATION,
  STATE_RUNNING,
  ensureSeasonTournament,
} from './tournamentService.js';
import { closeRegistrationAndSeed } from './bracketService.js';
import { bracketRounds, placeForLoser } from '../domain/bracket.js';
import { dueRoundOnDate, seasonNumberOf } from '../domain/season.js';
import {
  type ChampionPayload,
  type FightResultPayload,
  type TournamentFinishedPayload,
} from '../domain/notifications.js';
import { ApiError } from './errors.js';

/**
 * Season scheduler (docs/vision.md 1.3): a state machine driven by the
 * calendar. One tick performs every due transition:
 *
 *   registration (day 1..20)  --(hard close, day 20)-->  locked
 *   locked (tactics, 21..24)  --(day 25)-------------->  running
 *   running                   --(one round per day)-->   finished + awards
 *
 * Concurrency is guarded by a Redis lock (SET NX PX + compare-and-delete),
 * so only one instance simulates a phase. Every step is idempotent: bracket
 * rows and the scheduler_state journal decide what still needs doing, and a
 * forced re-run of the same phase is a no-op.
 */

export interface RedisLike {
  set(key: string, value: string, mode: 'PX', ttl: number, arg: 'NX'): Promise<unknown>;
  eval(script: string, numKeys: number, key: string, arg: string): Promise<unknown>;
}

export interface SchedulerDeps {
  repo: Repo;
  config: AppConfig;
  storage: Storage;
  redis: RedisLike | null;
}

export interface TickResult {
  actions: string[];
  skipped?: 'locked' | 'nothing_due';
}

const LOCK_TTL_MS = 60_000;
const RELEASE_SCRIPT =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

/** Run fn under the distributed lock; without Redis (tests) run directly. */
async function withSeasonLock(
  deps: SchedulerDeps,
  season: number,
  fn: () => Promise<TickResult>,
): Promise<TickResult> {
  if (!deps.redis) return fn();
  const key = `lock:scheduler:${season}`;
  const token = `${process.pid}:${Date.now()}:${Math.random()}`;
  const acquired = await deps.redis.set(key, token, 'PX', LOCK_TTL_MS, 'NX');
  if (!acquired) return { actions: [], skipped: 'locked' };
  try {
    return await fn();
  } finally {
    await deps.redis.eval(RELEASE_SCRIPT, 1, key, token);
  }
}

function totalRoundsOf(tournament: TournamentRow): number {
  return bracketRounds(tournament.bracket_size ?? 16);
}

/** Public entry: one scheduler pass for the season containing `now`. */
export async function schedulerTick(
  deps: SchedulerDeps,
  now: Date,
  opts: { force?: boolean } = {},
): Promise<TickResult> {
  await ensureSeasonTournament(deps.repo, now);
  const season = seasonNumberOf(now);
  return withSeasonLock(deps, season, () => runPhaseMachine(deps, season, now, opts.force ?? false));
}

async function runPhaseMachine(
  deps: SchedulerDeps,
  season: number,
  now: Date,
  force: boolean,
): Promise<TickResult> {
  const repo = deps.repo;
  const tournament = await repo.findTournamentBySeason(season);
  if (!tournament) return { actions: [], skipped: 'nothing_due' };
  const actions: string[] = [];
  const total = totalRoundsOf(tournament);

  // Journal state (rounds already completed).
  const journal = (await repo.getSchedulerState(`schedule:${tournament.id}`)) as
    | { rounds_done?: number }
    | null;
  const roundsDone = journal?.rounds_done ?? 0;

  // 1. Registration -> locked (hard close on the calendar boundary or force).
  if (tournament.state === STATE_REGISTRATION) {
    const closed = now.getTime() > tournament.reg_closes_at.getTime();
    if (closed || force) {
      await closeRegistrationAndSeed(repo, tournament, deps.config.rngSalt);
      actions.push('closed_registration');
      return { actions };
    }
    return { actions, skipped: 'nothing_due' };
  }

  // 2. Locked -> running (first round due from day 25, or force).
  if (tournament.state === STATE_LOCKED) {
    const due = dueRoundOnDate(now, season, roundsDone, total);
    if (due === null && !force) return { actions, skipped: 'nothing_due' };
    await repo.updateTournamentState(tournament.id, STATE_RUNNING);
    actions.push('started_running');
  }

  // 3. Running: simulate every due round (one per calendar day, catch-up on
  //    the last day). Force runs the next pending round regardless of date.
  const current = await repo.findTournamentById(tournament.id);
  if (!current || current.state !== STATE_RUNNING) return { actions };
  const done = (await repo.getSchedulerState(`schedule:${current.id}`)) as
    | { rounds_done?: number }
    | null;
  let rounds = done?.rounds_done ?? 0;
  const totalRounds = totalRoundsOf(current);

  for (;;) {
    // Rounds always follow the calendar (one per day, catch-up on the last
    // day), even in forced ticks: force only shortcuts the phase gates
    // above. Out-of-band rounds are the admin 'run_round'/'finish' actions.
    const due = dueRoundOnDate(now, season, rounds, totalRounds);
    if (due === null) break;
    await runRound(deps, current, rounds + 1, now);
    rounds += 1;
    await repo.upsertSchedulerState(`schedule:${current.id}`, {
      rounds_done: rounds,
      updated_at: now.toISOString(),
    });
    actions.push(`round_${rounds}`);
    if (rounds >= totalRounds) break; // awards ran inside runRound
  }

  return { actions };
}

/** The next round that still has unprocessed brackets (journal-independent). */
async function nextPendingRound(
  deps: SchedulerDeps,
  tournament: TournamentRow,
  roundsDone: number,
): Promise<number | null> {
  const total = totalRoundsOf(tournament);
  for (let round = roundsDone + 1; round <= total; round++) {
    const brackets = await deps.repo.listBrackets(tournament.id, round);
    if (brackets.length === 0) return round; // round not created yet
    if (brackets.some((b) => b.status === 0)) return round;
  }
  return null;
}

/**
 * Simulate one full round in this scheduler run: every pending match of the
 * round (batch), BYE walkovers, winner advancement, and — for the final —
 * the award ceremony. Injuries never remove a fighter from the grid: they
 * only lower form via clampFormForFight (docs/balance.md 4.2).
 */
async function runRound(
  deps: SchedulerDeps,
  tournament: TournamentRow,
  round: number,
  now: Date,
): Promise<void> {
  const repo = deps.repo;
  const total = totalRoundsOf(tournament);
  // Pinned at grid time (bracketService): a mid-season switch of the active
  // engine version never mixes versions across this season's bouts.
  const engine = await getEngineConfigForTournament(repo, tournament.id);
  const brackets = await repo.listBrackets(tournament.id, round);

  for (const bracket of brackets) {
    if (bracket.status !== 0) continue; // idempotent re-run

    if (bracket.is_bye || bracket.player_a === null || bracket.player_b === null) {
      // Walkover: the present side advances without a fight.
      const winner = bracket.player_a ?? bracket.player_b;
      await repo.updateBracketWinner(bracket.id, winner, 2, null);
      continue;
    }

    // The final is a title fight when a reigning champion takes part in it.
    let isTitleFight = false;
    if (round === total) {
      const prev = await repo.findChampionshipBySeason(tournament.season - 1);
      isTitleFight =
        prev !== null && (prev.player_id === bracket.player_a || prev.player_id === bracket.player_b);
      if (isTitleFight) await repo.setBracketTitleFight(bracket.id, true);
    }

    const fight = await runBracketFight(repo, engine, tournament, bracket, {
      storage: deps.storage,
      winRewardSoft: deps.config.winRewardSoft,
      titleFightRewardMult: 1.5,
    }, { isTitleFight });

    // Functional notifications (tech-stack 2.6): fight result to humans only.
    await notifyFightResult(deps, tournament, bracket.player_a, bracket.player_b, fight);
  }

  if (round < total) {
    await advanceWinners(repo, tournament, round);
  } else {
    await awardSeason(deps, tournament, now);
  }
}

/** Pair this round's winners (ordered by match_slot) into the next round. */
async function advanceWinners(
  repo: Repo,
  tournament: TournamentRow,
  round: number,
): Promise<void> {
  const done = await repo.listBrackets(tournament.id, round);
  const winners = done
    .sort((a, b) => a.match_slot - b.match_slot)
    .map((b) => b.winner_id);
  for (let i = 0; i < winners.length; i += 2) {
    const slot = i / 2;
    const existing = await repo.findBracket(tournament.id, round + 1, slot);
    if (existing) continue; // idempotent
    await repo.insertBracket({
      tournament_id: tournament.id,
      round: round + 1,
      match_slot: slot,
      player_a: winners[i] ?? null,
      player_b: winners[i + 1] ?? null,
      is_bye: winners[i] === null || winners[i + 1] === null,
      is_title_fight: false,
      status: 0,
    });
  }
}

/** Belt, hall of fame, defense counter, season closing (vision 1.3). */
export async function awardSeason(
  deps: SchedulerDeps,
  tournament: TournamentRow,
  now: Date,
): Promise<void> {
  const repo = deps.repo;
  const total = totalRoundsOf(tournament);
  const finalBrackets = await repo.listBrackets(tournament.id, total);
  const final = finalBrackets.find((b) => b.match_slot === 0) ?? finalBrackets[0];
  const champion = final?.winner_id ?? null;
  if (champion === null) return;

  // Same champion as last season -> a successful title defense.
  const prev = await repo.findChampionshipBySeason(tournament.season - 1);
  if (prev && prev.player_id === champion) {
    await repo.incrementChampionshipDefenses(champion);
  } else {
    await repo.insertChampionship(champion, tournament.season);
  }

  await repo.updateTournamentState(tournament.id, STATE_FINISHED, {
    champion_player_id: champion,
    finished_at: now,
  });

  const champPlayer = await repo.findPlayerById(champion);
  if (champPlayer?.user_id !== null && champPlayer?.user_id !== undefined) {
    const championPayload: ChampionPayload = {
      season: tournament.season,
      message: 'Ты — чемпион сезона. Пояс твой.',
    };
    await repo.insertNotification(champPlayer.user_id, 'champion', championPayload);
  }

  // tournament_finished per participant: champion name + the recipient's
  // place (top of their eliminated bucket), humans only.
  const championName = champPlayer?.name ?? '';
  const size = tournament.bracket_size ?? 16;
  const allBrackets = await repo.listBrackets(tournament.id);
  const regs = await repo.listRegistrations(tournament.id);
  for (const reg of regs) {
    if (reg.player_id === champion) continue;
    const player = await repo.findPlayerById(reg.player_id);
    if (!player || player.user_id === null) continue;
    const lostRounds = allBrackets
      .filter(
        (b) =>
          b.winner_id !== null &&
          b.winner_id !== reg.player_id &&
          (b.player_a === reg.player_id || b.player_b === reg.player_id),
      )
      .map((b) => b.round);
    const payload: TournamentFinishedPayload = { champion: championName };
    if (lostRounds.length > 0) {
      payload.place = placeForLoser(size, Math.max(...lostRounds));
    }
    await repo.insertNotification(player.user_id, 'tournament_finished', payload);
  }
}

// ---------- notifications helpers (humans only; bots have no user) ----------

async function notifyFightResult(
  deps: SchedulerDeps,
  tournament: TournamentRow,
  playerA: number,
  playerB: number,
  fight: SimulatedFight,
): Promise<void> {
  // Fixed payload schema (domain/notifications.ts); engine 'DEC' -> 'decision'.
  const methodMap: Record<string, FightResultPayload['method']> = {
    KO: 'ko',
    TKO: 'tko',
    SUB: 'sub',
    DEC: 'decision',
  };
  const method = methodMap[fight.log.result.method] ?? 'decision';
  for (const playerId of [playerA, playerB]) {
    const player = await deps.repo.findPlayerById(playerId);
    if (!player || player.user_id === null) continue;
    const opponentId = playerId === playerA ? playerB : playerA;
    const opponent = await deps.repo.findPlayerById(opponentId);
    const payload: FightResultPayload = {
      fight_id: fight.fightId,
      opponent: opponent?.name ?? '',
      outcome: playerId === fight.winnerId ? 'win' : 'loss',
      method,
    };
    await deps.repo.insertNotification(player.user_id, 'fight_result', payload);
  }
}

/** bracket_created is emitted by closeRegistrationAndSeed (single seeding point). */

/** Admin force: run one tick ignoring the calendar (admin key checked in routes). */
export async function adminForcePhase(
  deps: SchedulerDeps,
  now: Date,
  action: 'tick' | 'close_registration' | 'run_round' | 'finish',
): Promise<TickResult> {
  if (action === 'tick') return schedulerTick(deps, now, { force: true });
  const season = seasonNumberOf(now);
  return withSeasonLock(deps, season, async () => {
    await ensureSeasonTournament(deps.repo, now);
    const tournament = await deps.repo.findTournamentBySeason(season);
    if (!tournament) throw new ApiError(404, 'no_tournament', 'No tournament for the current season');
    const actions: string[] = [];
    if (action === 'close_registration') {
      if (tournament.state !== STATE_REGISTRATION) {
        throw new ApiError(409, 'wrong_state', 'Registration is not open');
      }
      await closeRegistrationAndSeed(deps.repo, tournament, deps.config.rngSalt);
      actions.push('closed_registration');
    } else if (action === 'run_round') {
      if (tournament.state === STATE_LOCKED) {
        await deps.repo.updateTournamentState(tournament.id, STATE_RUNNING);
        actions.push('started_running');
      }
      const fresh = await deps.repo.findTournamentById(tournament.id);
      if (!fresh || fresh.state !== STATE_RUNNING) {
        throw new ApiError(409, 'wrong_state', 'Season is not running');
      }
      const journal = (await deps.repo.getSchedulerState(`schedule:${fresh.id}`)) as
        | { rounds_done?: number }
        | null;
      const rounds = journal?.rounds_done ?? 0;
      const pending = await nextPendingRound(deps, fresh, rounds);
      if (pending !== null) {
        await runRound(deps, fresh, pending, now);
        await deps.repo.upsertSchedulerState(`schedule:${fresh.id}`, {
          rounds_done: pending,
          updated_at: now.toISOString(),
        });
        actions.push(`round_${pending}`);
      }
    } else {
      // finish: run everything that is still pending, awards included.
      let guard = 0;
      for (;;) {
        const fresh = await deps.repo.findTournamentById(tournament.id);
        if (!fresh || fresh.state === STATE_FINISHED) break;
        const journal = (await deps.repo.getSchedulerState(`schedule:${fresh.id}`)) as
          | { rounds_done?: number }
          | null;
        const rounds = journal?.rounds_done ?? 0;
        const pending = await nextPendingRound(deps, fresh, rounds);
        if (pending === null) break;
        if (fresh.state === STATE_LOCKED) {
          await deps.repo.updateTournamentState(fresh.id, STATE_RUNNING);
        }
        await runRound(deps, fresh, pending, now);
        await deps.repo.upsertSchedulerState(`schedule:${fresh.id}`, {
          rounds_done: pending,
          updated_at: now.toISOString(),
        });
        actions.push(`round_${pending}`);
        if (++guard > 10) break; // safety net; grid depth is log2(128) = 7
      }
    }
    return { actions };
  });
}
