
/**
 * Shared stat helpers for the backend domain layer.
 * Stat scale 1..100 (docs/balance.md 4.1). These values NEVER leave the
 * server — they only drive gain/injury math and coach feedback.
 */

export const STAT_KEYS = [
  'punch_power',
  'punch_acc',
  'kicks',
  'clinch',
  'td',
  'td_def',
  'sub',
  'sub_def',
  'wrestling',
  'gnp',
  'endurance',
  'speed',
  'chin',
] as const;

export type StatKey = (typeof STAT_KEYS)[number];
export type StatBlockLike = Record<StatKey, number>;
export type StatDeltas = Partial<Record<StatKey, number>>;

/** Starting values without background/allocation (docs/database.md player_stats defaults). */
export const BASE_STATS: StatBlockLike = {
  punch_power: 25,
  punch_acc: 25,
  kicks: 25,
  clinch: 25,
  td: 25,
  td_def: 25,
  sub: 20,
  sub_def: 20,
  wrestling: 25,
  gnp: 20,
  endurance: 25,
  speed: 25,
  chin: 25,
};

export const STAT_MIN = 1;
export const STAT_MAX = 100;
/** Cap for starting stats at character creation (docs/balance.md 4.1). */
export const STARTING_STAT_CAP = 35;
/** Points a player distributes manually at creation (docs/balance.md 4.1). */
export const ALLOCATION_BUDGET = 10;

export const TRAIT_IDS = [
  'long_arms',
  'iron_chin',
  'heavy_hand',
  'engine',
  'fast_legs',
  'wrestling_base',
  'flexibility',
  'composure',
] as const;

export type TraitKey = (typeof TRAIT_IDS)[number];
export const MAX_TRAITS = 2;

export type StyleKey = 'striker' | 'wrestler' | 'balanced';
export const STYLE_IDS: Record<StyleKey, number> = { striker: 1, wrestler: 2, balanced: 3 };
/** DB id -> style key (1-based). */
export const STYLE_KEYS = ['striker', 'wrestler', 'balanced'] as const;
/** DB id -> background key (1-based). */
export const BACKGROUND_KEYS = [
  'boxing',
  'wrestling',
  'muay_thai',
  'bjj',
  'sambo',
  'karate',
  'street',
] as const;
/** DB id -> trait key (1-based). */
export const TRAIT_KEYS = TRAIT_IDS;

export const BACKGROUNDS = {
  boxing: { id: 1 },
  wrestling: { id: 2 },
  muay_thai: { id: 3 },
  bjj: { id: 4 },
  sambo: { id: 5 },
  karate: { id: 6 },
  street: { id: 7 },
} as const;

export type BackgroundKey = keyof typeof BACKGROUNDS;

interface BackgroundDef {
  id: number;
  statBonuses: Partial<StatBlockLike>;
  potentialBonuses: Partial<Record<StatKey, number>>;
}

/** docs/balance.md 4.1: starting stats and potential bonuses per background. */
export const BACKGROUND_DEFS: Record<BackgroundKey, BackgroundDef> = {
  boxing: {
    id: 1,
    statBonuses: { punch_power: 10, punch_acc: 8, chin: 5 },
    potentialBonuses: { punch_power: 10, punch_acc: 10 },
  },
  wrestling: {
    id: 2,
    statBonuses: { td: 10, wrestling: 8, td_def: 5 },
    potentialBonuses: { td: 10, wrestling: 10 },
  },
  muay_thai: {
    id: 3,
    statBonuses: { kicks: 10, punch_power: 5, clinch: 5 },
    potentialBonuses: { kicks: 10, clinch: 10 },
  },
  bjj: {
    id: 4,
    statBonuses: { sub: 10, sub_def: 5, td: 5 },
    potentialBonuses: { sub: 10, sub_def: 10 },
  },
  sambo: {
    id: 5,
    statBonuses: { td: 8, sub: 5, wrestling: 5 },
    potentialBonuses: { td: 8, sub: 8 },
  },
  karate: {
    id: 6,
    statBonuses: { kicks: 8, punch_acc: 5, speed: 5 },
    potentialBonuses: { kicks: 8 },
  },
  street: {
    id: 7,
    statBonuses: {},
    // Raw talent: +3 to every potential.
    potentialBonuses: Object.fromEntries(STAT_KEYS.map((k) => [k, 3])) as Partial<
      Record<StatKey, number>
    >,
  },
};

/** Striking stats get style_synergy 1.2 for strikers (docs/balance.md 4.2). */
export const STRIKER_STATS: ReadonlySet<StatKey> = new Set([
  'punch_power',
  'punch_acc',
  'kicks',
  'clinch',
]);

/** Grappling/wrestling stats get style_synergy 1.2 for wrestlers. */
export const WRESTLER_STATS: ReadonlySet<StatKey> = new Set([
  'td',
  'td_def',
  'wrestling',
  'gnp',
  'sub',
  'sub_def',
]);

export function styleSynergy(style: number, stat: StatKey): number {
  if (style === STYLE_IDS.striker) return STRIKER_STATS.has(stat) ? 1.2 : 0.8;
  if (style === STYLE_IDS.wrestler) return WRESTLER_STATS.has(stat) ? 1.2 : 0.8;
  return 1.0; // balanced: no bonus, no penalty
}

export function clampStat(value: number): number {
  return Math.max(STAT_MIN, Math.min(STAT_MAX, value));
}

export function averageStat(stats: StatBlockLike): number {
  let sum = 0;
  for (const k of STAT_KEYS) sum += stats[k]!;
  return sum / STAT_KEYS.length;
}
