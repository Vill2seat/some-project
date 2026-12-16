import type { Repo, TournamentRow } from './repo.js';
import { DEFAULT_TACTICS } from '@mma-league/engine';
import { generateBots, nextPowerOfTwo } from '../domain/bots.js';
import {
  MIN_BRACKET,
  MAX_BRACKET,
  assignSeedNumbers,
  buildFirstRound,
} from '../domain/bracket.js';
import { BACKGROUND_KEYS, TRAIT_IDS } from '../domain/stats.js';
import { STATE_LOCKED, STATE_REGISTRATION } from './tournamentService.js';
import { hashSeed } from '../domain/character.js';
import { conflict } from './errors.js';
import { getActiveEngineConfig } from './engineConfigService.js';
import type { BracketCreatedPayload } from '../domain/notifications.js';
import { bracketRounds } from '../domain/bracket.js';

/**
 * Matchmaking (docs/vision.md 1.3, docs/balance.md 4.7): closes registration,
 * sizes the grid to a power of two (16/32/64/128), fills empty slots with
 * honest filler bots (built exactly like beginner players) and seeds the
 * first round snake-style over Elo buckets. Everything is deterministic for
 * a given (season, registrations, salt).
 */

export interface BracketSummary {
  bracketSize: number;
  humans: number;
  bots: number;
  byes: number;
}

export async function closeRegistrationAndSeed(
  repo: Repo,
  tournament: TournamentRow,
  rngSalt: string,
  _opts: { force?: boolean } = {},
): Promise<BracketSummary> {
  if (tournament.state !== STATE_REGISTRATION) {
    throw conflict('wrong_state', 'Registration is already closed');
  }

  // The reigning champion is seeded into the next season's grid automatically
  // (vision 1.3: title fights continue season to season).
  const prevChampionship = await repo.findChampionshipBySeason(tournament.season - 1);
  if (prevChampionship) {
    const champ = await repo.findPlayerById(prevChampionship.player_id);
    if (champ) {
      await repo.registerPlayer(tournament.id, champ.id, DEFAULT_TACTICS, champ.mmr);
    }
  }

  const humans = await repo.listRegistrations(tournament.id);
  // Loud overflow rejection at close time: registrations stay in the DB
  // untouched so no entrant is lost and the admin can resolve the season.
  if (humans.length > MAX_BRACKET) {
    throw conflict('bracket_overflow', `Too many entrants (${humans.length}) for the maximum grid of ${MAX_BRACKET}`);
  }
  const bracketSize = nextPowerOfTwo(Math.max(humans.length, MIN_BRACKET));

  // Filler bots (vision 1.3): deterministic roster for the season, honest
  // beginner stats, no user accounts.
  const botDefs = generateBots(tournament.season, rngSalt, bracketSize - humans.length);
  const bots: { playerId: number; mmr: number }[] = [];
  for (const def of botDefs) {
    const botId = await repo.insertBotPlayer({
      name: def.name,
      weight_class: 1, // MVP: single weight class
      style: def.style === 'striker' ? 1 : def.style === 'wrestler' ? 2 : 3,
      background: backgroundId(def.background),
      traits: def.traits.map(traitId),
      mmr: def.mmr,
      form: def.form,
    });
    await repo.insertPlayerStats(botId, def.stats, def.stats);
    bots.push({ playerId: botId, mmr: def.mmr });
  }

  // Snake seeding over Elo buckets (top-8 bucket cannot meet before round 3).
  const entrants = [
    ...humans.map((r) => ({ playerId: r.player_id, mmr: r.seed_mmr })),
    ...bots,
  ];
  const seeds = assignSeedNumbers(entrants, `${rngSalt}:${tournament.season}`);
  for (const s of seeds) {
    await repo.setRegistrationSeed(tournament.id, s.playerId, s.seedNumber);
  }
  const seedToPlayer = new Map(seeds.map((s) => [s.seedNumber, s.playerId]));

  const pairs = buildFirstRound(seedToPlayer, bracketSize);
  for (const pair of pairs) {
    await repo.insertBracket({
      tournament_id: tournament.id,
      round: 1,
      match_slot: pair.matchSlot,
      player_a: pair.playerA,
      player_b: pair.playerB,
      is_bye: pair.isBye,
      is_title_fight: false,
      status: 0,
    });
  }

  await repo.updateTournamentState(tournament.id, STATE_LOCKED, { bracket_size: bracketSize });

  // Pin the engine version at grid time: every bout of this season runs on
  // exactly the config active at close (audit: a mid-season version switch
  // must never mix engine versions across rounds of the same season).
  const engine = await getActiveEngineConfig(repo);
  await repo.upsertSchedulerState(`engine:${tournament.id}`, {
    version: engine.version,
    config: engine.config,
  });

  // bracket_created (fixed payload schema, domain/notifications.ts): the
  // grid is drawn, every registered human learns the size and round count.
  // Emitted here — at the single seeding point — so every path that draws
  // the grid (scheduler tick, admin force) notifies exactly once.
  await notifyBracketCreated(repo, tournament.id, bracketSize);

  const byes = pairs.filter((p) => p.isBye).length;
  return { bracketSize, humans: humans.length, bots: bots.length, byes };
}

/** bracket_created: grid drawn, fixed payload (bracket_size + rounds). */
export async function notifyBracketCreated(
  repo: Repo,
  tournamentId: number,
  bracketSize: number,
): Promise<void> {
  const payload: BracketCreatedPayload = {
    bracket_size: bracketSize,
    rounds: bracketRounds(bracketSize),
  };
  const regs = await repo.listRegistrations(tournamentId);
  for (const reg of regs) {
    const player = await repo.findPlayerById(reg.player_id);
    // Bots have no user account and receive nothing (confirmed by the lead).
    if (!player || player.user_id === null) continue;
    await repo.insertNotification(player.user_id, 'bracket_created', payload);
  }
}

// String -> numeric id mapping comes from the stage 1 constants themselves,
// so the bot roster can never drift from player creation encoding.
function backgroundId(key: string): number {
  const idx = BACKGROUND_KEYS.indexOf(key as (typeof BACKGROUND_KEYS)[number]);
  return idx >= 0 ? idx + 1 : BACKGROUND_KEYS.length;
}

function traitId(key: string): number {
  const idx = TRAIT_IDS.indexOf(key as (typeof TRAIT_IDS)[number]);
  return idx >= 0 ? idx + 1 : 1;
}

/** Deterministic salt binding bot roster and seeding to the season. */
export function seasonSalt(base: string, season: number): string {
  return hashSeed(`${base}:${season}`).toString(36);
}
