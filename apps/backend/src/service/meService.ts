import type { Repo } from './repo.js';
import { applyIdleDays, daysBetween, utcDateOf } from '../domain/fatigue.js';
import {
  bodyState,
  bodyStateLabel,
  conditionPhrase,
  type BodyState,
  type InjuryView,
} from '../domain/feedback.js';
import { type ActivityLevel } from '../domain/gym.js';
import { BACKGROUND_KEYS, STYLE_KEYS, TRAIT_KEYS } from '../domain/stats.js';

/**
 * Profile assembly for GET /v1/me. Contains NO numeric stats, potential,
 * fatigue or form (vision 1.3) — only identity, career facts, qualitative
 * condition and public numbers (MMR, wallet, career record).
 */

export interface MeProfile {
  user_id: number;
  player: {
    id: number;
    name: string;
    style: string;
    background: string;
    traits: string[];
    weight_class: number;
    mmr: number;
    gym: { id: number; name: string } | null;
  } | null;
  /** Public bout results and belt facts — results, not body characteristics. */
  career: { wins: number; losses: number; titles: number; defenses: number };
  condition: {
    state: BodyState | 'injured';
    label: { ru: string; en: string };
    coach: { ru: string; en: string };
    injury: InjuryView | null;
  } | null;
  wallet: { soft: number; hard: number };
}

function styleKey(id: number): string {
  return STYLE_KEYS[id - 1] ?? 'balanced';
}

function backgroundKey(id: number): string {
  return BACKGROUND_KEYS[id - 1] ?? 'street';
}

function traitKeys(ids: number[]): string[] {
  return ids
    .map((id) => TRAIT_KEYS[id - 1])
    .filter((t): t is NonNullable<typeof t> => typeof t === 'string');
}

export async function getMe(repo: Repo, userId: number): Promise<MeProfile> {
  const player = await repo.findPlayerByUserId(userId);
  if (!player) {
    return {
      user_id: userId,
      player: null,
      career: { wins: 0, losses: 0, titles: 0, defenses: 0 },
      condition: null,
      wallet: { soft: 0, hard: 0 },
    };
  }
  const fstate = await repo.getFatigueState(player.id);
  const today = utcDateOf(new Date());
  const injured = fstate.injury_until !== null && today <= fstate.injury_until;
  const membership = await repo.findMembership(player.id);
  let gym: { id: number; name: string } | null = null;
  if (membership) {
    const gymRow = await repo.findGymById(membership.gym_id);
    if (gymRow) gym = { id: gymRow.id, name: gymRow.name };
  }
  const wallet = await repo.getWallet(player.id);

  // Display-only idle adjustment so the shown state is not stale; persisted
  // values are updated on the next daily action.
  let displayFatigue = fstate.fatigue;
  if (fstate.last_action) {
    const elapsed = daysBetween(fstate.last_action, today);
    if (elapsed > 0) {
      displayFatigue = applyIdleDays(
        { fatigue: fstate.fatigue, form: player.form, skippedDays: 0 },
        elapsed,
        fstate.last_action,
        fstate.injury_until,
      ).fatigue;
    }
  }

  const state: BodyState | 'injured' = injured ? 'injured' : bodyState(displayFatigue);
  const career = await repo.careerRecord(player.id);
  const injury: InjuryView | null = injured
    ? {
        kind: fstate.injury_kind === 2 ? 'sparring' : 'training',
        days_left: daysBetween(today, fstate.injury_until!) + 1,
      }
    : null;
  return {
    user_id: userId,
    player: {
      id: player.id,
      name: player.name,
      style: styleKey(player.style),
      background: backgroundKey(player.background),
      traits: traitKeys(player.traits),
      weight_class: player.weight_class,
      mmr: player.mmr,
      gym,
    },
    career,
    condition: {
      state,
      label: {
        ru: injured ? 'травмирован' : bodyStateLabel(bodyState(displayFatigue), 'ru'),
        en: injured ? 'injured' : bodyStateLabel(bodyState(displayFatigue), 'en'),
      },
      coach: {
        ru: injured
          ? `Травма: тренировки недоступны ещё ${injury!.days_left} дн.`
          : conditionPhrase(displayFatigue, 'ru'),
        en: injured
          ? `Injured: no training for ${injury!.days_left} more day(s).`
          : conditionPhrase(displayFatigue, 'en'),
      },
      injury,
    },
    wallet: { soft: wallet.soft_currency, hard: wallet.hard_currency },
  };
}

export interface LeaderboardRow {
  position: number;
  name: string;
  mmr: number;
}

export async function eloLeaderboard(repo: Repo, limit = 50): Promise<LeaderboardRow[]> {
  const top = await repo.topPlayersByMmr(limit);
  return top.map((r, i) => ({ position: i + 1, name: r.name, mmr: r.mmr }));
}

export interface WinsLeaderboardRow {
  position: number;
  player_id: number;
  name: string;
  wins: number;
}

/** Career wins from implemented bouts — public results, never body stats. */
export async function winsLeaderboard(repo: Repo, limit = 50): Promise<WinsLeaderboardRow[]> {
  const top = await repo.topPlayersByWins(limit);
  return top.map((r, i) => ({ position: i + 1, player_id: r.player_id, name: r.name, wins: r.wins }));
}

export interface ChampionsLeaderboardRow {
  position: number;
  season: number;
  player_id: number;
  name: string;
  defenses: number;
}

/** Hall of fame: every champion, newest season first (vision 1.3). */
export async function championsLeaderboard(repo: Repo, limit = 50): Promise<ChampionsLeaderboardRow[]> {
  const rows = await repo.listChampions();
  return rows.slice(0, limit).map((r, i) => ({
    position: i + 1,
    season: r.season,
    player_id: r.player_id,
    name: r.name,
    defenses: r.defenses,
  }));
}

/** Activity level helper re-export for gyms leaderboard route. */
export type { ActivityLevel };
