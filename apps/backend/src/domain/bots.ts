import { mulberry32 } from '@mma-league/engine';
import { MAX_BRACKET } from './bracket.js';
import {
  BACKGROUND_KEYS,
  BASE_STATS,
  STAT_KEYS,
  TRAIT_IDS,
  type BackgroundKey,
  type StatBlockLike,
  type StatKey,
  type StyleKey,
  type TraitKey,
} from './stats.js';

/**
 * Tournament filler bots (docs/vision.md 1.3: "боты-заполнители с честными
 * статами"). A bot is built exactly like a fresh beginner character — base
 * stats, a random background, a random 10-point allocation — so bots never
 * have an unfair edge over real players. Everything is derived from a seeded
 * RNG so a season's bot roster is reproducible.
 */

export interface BotDefinition {
  name: string;
  style: StyleKey;
  background: BackgroundKey;
  traits: TraitKey[];
  stats: StatBlockLike;
  mmr: number;
  form: number;
}

/**
 * Next power of two >= n within the allowed bracket range. Refuses to grow
 * past MAX_BRACKET: an overflow must be a loud error at close time, never a
 * silently truncated grid (audit: participants 129+ used to vanish).
 */
export function nextPowerOfTwo(n: number): 16 | 32 | 64 | 128 {
  if (n <= 16) return 16;
  if (n <= 32) return 32;
  if (n <= 64) return 64;
  if (n <= MAX_BRACKET) return 128;
  throw new Error(`bracket_overflow: ${n} entrants exceed the maximum grid of ${MAX_BRACKET}`);
}

/** Deterministic bot roster for a season: 128 entries covers any grid. */
export function generateBots(season: number, rngSalt: string, count = 128): BotDefinition[] {
  const rng = mulberry32(hashString(`${season}:bots:${rngSalt}`));
  const bots: BotDefinition[] = [];
  for (let i = 0; i < count; i++) {
    const background = BACKGROUND_KEYS[Math.floor(rng() * BACKGROUND_KEYS.length)]!;
    // 10-point allocation spread over random stats, like a beginner player.
    const allocation = {} as Partial<Record<StatKey, number>>;
    let budget = 10;
    while (budget > 0) {
      const key = STAT_KEYS[Math.floor(rng() * STAT_KEYS.length)]!;
      const base = BASE_STATS[key]!;
      const spent = Math.min(budget, Math.floor(rng() * 4) + 1);
      const current = allocation[key] ?? 0;
      if (base + current + spent <= 35) {
        allocation[key] = current + spent;
        budget -= spent;
      }
    }
    const stats = {} as StatBlockLike;
    const bgBonuses: Partial<Record<StatKey, number>> = botStatBonuses(background);
    for (const key of STAT_KEYS) {
      const base = BASE_STATS[key]!;
      stats[key] = Math.min(35, base + (bgBonuses[key] ?? 0) + (allocation[key] ?? 0));
    }
    const style: StyleKey = (['striker', 'wrestler', 'balanced'] as const)[Math.floor(rng() * 3)]!;
    const traits: TraitKey[] = [];
    const traitCount = rng() < 0.6 ? 1 : rng() < 0.5 ? 2 : 0;
    while (traits.length < traitCount) {
      const t = TRAIT_IDS[Math.floor(rng() * TRAIT_IDS.length)]!;
      if (!traits.includes(t)) traits.push(t);
    }
    // MMR spread around the beginner 1000 so seeding looks realistic.
    const mmr = 900 + Math.floor(rng() * 200);
    bots.push({
      name: `Bot ${season}-${i + 1}`,
      style,
      background,
      traits,
      stats,
      mmr,
      form: 100,
    });
  }
  return bots;
}

function botStatBonuses(background: BackgroundKey): Partial<Record<StatKey, number>> {
  // Mirror the player background bonuses (docs/balance.md 4.1) without
  // importing BACKGROUND_DEFS to avoid a circular dependency.
  switch (background) {
    case 'boxing':
      return { punch_power: 10, punch_acc: 8, chin: 5 };
    case 'wrestling':
      return { td: 10, wrestling: 8, td_def: 5 };
    case 'muay_thai':
      return { kicks: 10, punch_power: 5, clinch: 5 };
    case 'bjj':
      return { sub: 10, sub_def: 5, td: 5 };
    case 'sambo':
      return { td: 8, sub: 5, wrestling: 5 };
    case 'karate':
      return { kicks: 8, punch_acc: 5, speed: 5 };
    case 'street':
      return {};
  }
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
