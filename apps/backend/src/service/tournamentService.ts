import type { Repo } from './repo.js';
import { badRequest, conflict } from './errors.js';
import { getActiveEngineConfig } from './engineConfigService.js';
import { DEFAULT_TACTICS } from '@mma-league/engine';
import { bracketRounds, MAX_BRACKET } from '../domain/bracket.js';
import {
  FIRST_ROUND_DAY,
  REG_CLOSE_DAY,
  TACTICS_DEADLINE_DAY,
  dayStartUtc,
  seasonNumberOf,
  seasonStart,
} from '../domain/season.js';

/**
 * Season lifecycle and registration (docs/vision.md 1.3, docs/roadmap.md
 * stage 2). One tournament per calendar month (season = year*12+month).
 * Registration opens on day 1 and closes HARD on day 20; tactics can be
 * changed once (latest value wins) until the day-24 deadline, after that the
 * stored tactics (or the default) are locked in.
 */

export const STATE_PENDING = 0;
export const STATE_REGISTRATION = 1;
export const STATE_LOCKED = 2;
export const STATE_RUNNING = 3;
export const STATE_FINISHED = 4;

/** Registration DTO — no ratings or stats leave the server. */
export interface TournamentView {
  season: number;
  state: 'upcoming' | 'registration' | 'locked' | 'running' | 'finished';
  reg_closes_at: string;
  participants: number;
  registered: boolean;
}

function stateLabel(state: number): TournamentView['state'] {
  return (['upcoming', 'registration', 'locked', 'running', 'finished'] as const)[state] ?? 'upcoming';
}

/** Ensure a tournament row exists for the season containing `now`. */
export async function ensureSeasonTournament(repo: Repo, now: Date): Promise<void> {
  const season = seasonNumberOf(now);
  const existing = await repo.findTournamentBySeason(season);
  if (existing) return;
  const engine = await getActiveEngineConfig(repo);
  const start = seasonStart(season);
  const regCloses = new Date(start);
  regCloses.setUTCDate(REG_CLOSE_DAY);
  regCloses.setUTCHours(23, 59, 59, 999);
  await repo.upsertTournamentSeason({
    season,
    state: STATE_REGISTRATION,
    reg_opens_at: start,
    reg_closes_at: regCloses,
    config: engine.config,
    engine_version: engine.version,
  });
}

export async function tournamentStatus(repo: Repo, now: Date): Promise<TournamentView & { tournamentId: number }> {
  await ensureSeasonTournament(repo, now);
  const season = seasonNumberOf(now);
  const tournament = (await repo.findTournamentBySeason(season))!;
  return {
    tournamentId: tournament.id,
    season: tournament.season,
    state: stateLabel(tournament.state),
    reg_closes_at: tournament.reg_closes_at.toISOString(),
    participants: await repo.countRegistrations(tournament.id),
    registered: false,
  };
}

// ---------- full tournament view (client tournament screen) ----------

export interface TournamentMatchView {
  slot: number;
  a: { id: number; name: string | null } | null;
  b: { id: number; name: string | null } | null;
  winner_id: number | null;
  is_bye: boolean;
  is_title_fight: boolean;
  fight_id: number | null;
  /** false = pending, true = simulated or walkover. */
  finished: boolean;
}

export interface TournamentDetailView extends TournamentView {
  tournamentId: number;
  reg_opens_at: string;
  tactics_deadline_at: string;
  rounds_start_at: string;
  bracket_size: number | null;
  total_rounds: number | null;
  /** True once the day-24 deadline has passed: tactics can no longer change. */
  tactics_locked: boolean;
  /**
   * The caller's tactics once they made their one explicit choice, or null
   * when they are not registered or have not chosen yet (the registration
   * pre-fill with DEFAULT_TACTICS is not exposed).
   */
  my_tactics: unknown | null;
  champion: { id: number; name: string | null } | null;
  /** Hall of fame archive: every champion row, the current season included. */
  champions_history: { season_id: number; player_id: number; name: string | null; defenses: number }[];
  bracket: { round: number; matches: TournamentMatchView[] }[];
}

/**
 * Everything the client tournament screen needs in one call: window dates,
 * registration status, the caller's tactics and the bracket grouped by
 * round with fighter names. No ratings, stats, fatigue or form here.
 */
export async function tournamentDetailView(
  repo: Repo,
  userId: number | null,
  now: Date,
): Promise<TournamentDetailView> {
  await ensureSeasonTournament(repo, now);
  const season = seasonNumberOf(now);
  const tournament = (await repo.findTournamentBySeason(season))!;
  const start = seasonStart(season);
  const dayIso = (day: number, endOfDay = false): string => {
    const d = new Date(start);
    d.setUTCDate(day);
    d.setUTCHours(endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
    return d.toISOString();
  };

  const regs = await repo.listRegistrations(tournament.id);
  const player = userId !== null ? await repo.findPlayerByUserId(userId) : null;
  const myRegistration = player ? regs.find((r) => r.player_id === player.id) : undefined;

  // Bracket with fighter names (grouped by round, ordered by match slot).
  const bracketRows = tournament.bracket_size !== null ? await repo.listBrackets(tournament.id) : [];
  const ids = new Set<number>();
  for (const b of bracketRows) {
    if (b.player_a !== null) ids.add(b.player_a);
    if (b.player_b !== null) ids.add(b.player_b);
  }
  const nameById = new Map<number, string | null>();
  await Promise.all(
    [...ids].map(async (id) => {
      const p = await repo.findPlayerById(id);
      nameById.set(id, p?.name ?? null);
    }),
  );
  const person = (id: number | null): { id: number; name: string | null } | null =>
    id === null ? null : { id, name: nameById.get(id) ?? null };
  const byRound = new Map<number, TournamentMatchView[]>();
  for (const b of bracketRows) {
    const list = byRound.get(b.round) ?? [];
    list.push({
      slot: b.match_slot,
      a: person(b.player_a),
      b: person(b.player_b),
      winner_id: b.winner_id,
      is_bye: b.is_bye,
      is_title_fight: b.is_title_fight,
      fight_id: b.fight_id,
      finished: b.status !== 0,
    });
    byRound.set(b.round, list);
  }
  const bracket = [...byRound.entries()]
    .sort(([r1], [r2]) => r1 - r2)
    .map(([round, matches]) => ({ round, matches: matches.sort((m1, m2) => m1.slot - m2.slot) }));

  const championId = tournament.champion_player_id;
  const championsHistory = await repo.listChampions();
  return {
    tournamentId: tournament.id,
    season: tournament.season,
    state: stateLabel(tournament.state),
    reg_opens_at: dayIso(1),
    reg_closes_at: tournament.reg_closes_at.toISOString(),
    tactics_deadline_at: dayIso(TACTICS_DEADLINE_DAY, true),
    rounds_start_at: dayIso(FIRST_ROUND_DAY),
    participants: regs.length,
    registered: myRegistration !== undefined,
    bracket_size: tournament.bracket_size,
    total_rounds: tournament.bracket_size !== null ? bracketRounds(tournament.bracket_size) : null,
    tactics_locked: now.getUTCDate() > TACTICS_DEADLINE_DAY || tournament.state >= STATE_RUNNING,
    // Only an explicit choice counts (see setTournamentTactics): the
    // registration pre-fill stays invisible to the client.
    my_tactics: myRegistration?.tactics_set ? myRegistration.tactics : null,
    champion: championId !== null ? { id: championId, name: nameById.get(championId) ?? null } : null,
    champions_history: championsHistory.map((c) => ({
      season_id: c.season,
      player_id: c.player_id,
      name: c.name,
      defenses: c.defenses,
    })),
    bracket,
  };
}

/** Register the caller's player into the current season. Idempotent. */
export async function registerForTournament(
  repo: Repo,
  userId: number,
  now: Date,
  tactics?: unknown,
): Promise<{ registered: boolean; closesAt: string }> {
  await ensureSeasonTournament(repo, now);
  const season = seasonNumberOf(now);
  const tournament = (await repo.findTournamentBySeason(season))!;

  // Hard close: registration is impossible even one second past the window.
  const nowMs = now.getTime();
  if (nowMs > tournament.reg_closes_at.getTime() || tournament.state !== STATE_REGISTRATION) {
    throw conflict('registration_closed', 'Registration for this season is closed');
  }

  const player = await repo.findPlayerByUserId(userId);
  if (!player) throw badRequest('no_character', 'Create a character first');

  // Hard cap (lead decision after the audit): the grid can never exceed
  // MAX_BRACKET, so registration stops at the 128th entrant instead of
  // failing later at close time.
  if ((await repo.countRegistrations(tournament.id)) >= MAX_BRACKET) {
    throw conflict('tournament_full', 'Registration is full: the grid is complete');
  }

  const registered = await repo.registerPlayer(
    tournament.id,
    player.id,
    tactics ?? DEFAULT_TACTICS,
    player.mmr,
    // An explicit tactics payload at registration is the one choice.
    tactics !== undefined,
  );
  return { registered, closesAt: tournament.reg_closes_at.toISOString() };
}

/** Change tournament tactics (once per season, until the deadline). */
export async function setTournamentTactics(
  repo: Repo,
  userId: number,
  now: Date,
  tactics: unknown,
): Promise<void> {
  const season = seasonNumberOf(now);
  const tournament = await repo.findTournamentBySeason(season);
  if (!tournament) throw badRequest('no_tournament', 'No tournament this season');
  const day = now.getUTCDate();
  if (day > TACTICS_DEADLINE_DAY || tournament.state >= STATE_RUNNING) {
    throw conflict('tactics_locked', 'Tactics are locked for this season');
  }
  const player = await repo.findPlayerByUserId(userId);
  if (!player) throw badRequest('no_character', 'Create a character first');

  // Tactics are chosen strictly once per tournament (docs/vision.md).
  // A registration made with an explicit tactics payload counts as the
  // choice; a default pre-fill does not (the player may still choose).
  const registration = (await repo.listRegistrations(tournament.id)).find(
    (r) => r.player_id === player.id,
  );
  if (!registration) {
    throw badRequest('not_registered', 'Register for the tournament first');
  }
  if (registration.tactics_set) {
    throw conflict('tactics_already_set', 'Tactics were already chosen for this tournament');
  }
  await repo.updateRegistrationTactics(tournament.id, player.id, tactics);
}

export { dayStartUtc };
