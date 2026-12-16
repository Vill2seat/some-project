import { mulberry32 } from '@mma-league/engine';
import {
  ALLOCATION_BUDGET,
  BACKGROUNDS,
  BACKGROUND_DEFS,
  BASE_STATS,
  MAX_TRAITS,
  STARTING_STAT_CAP,
  STAT_KEYS,
  TRAIT_IDS,
  type BackgroundKey,
  type StatBlockLike,
  type StatKey,
  type TraitKey,
  clampStat,
} from './stats.js';

/**
 * Character creation math (docs/balance.md 4.1). Pure functions only.
 *
 * Note: the `wrestling_base` trait shifts (td +8, gnp +5, sub −5) are NOT
 * baked into stored stats — the fight engine applies them at simulation time
 * (engine TRAIT_STAT_SHIFTS), so baking them in would double-count them.
 */

export interface CharacterInput {
  background: BackgroundKey;
  traits: TraitKey[];
  allocation: Partial<Record<StatKey, number>>;
}

export class ValidationError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function validateCharacterInput(input: CharacterInput): void {
  if (!(input.background in BACKGROUNDS)) {
    throw new ValidationError('invalid_background', 'Unknown background');
  }
  if (input.traits.length > MAX_TRAITS) {
    throw new ValidationError('too_many_traits', 'At most 2 traits are allowed');
  }
  const seen = new Set<string>();
  for (const t of input.traits) {
    if (!(TRAIT_IDS as readonly string[]).includes(t)) {
      throw new ValidationError('invalid_trait', `Unknown trait: ${t}`);
    }
    if (seen.has(t)) {
      throw new ValidationError('duplicate_trait', `Trait repeated: ${t}`);
    }
    seen.add(t);
  }
  let total = 0;
  for (const [key, value] of Object.entries(input.allocation)) {
    if (!STAT_KEYS.includes(key as StatKey)) {
      throw new ValidationError('invalid_allocation_stat', `Unknown stat: ${key}`);
    }
    if (!Number.isInteger(value) || value < 0) {
      throw new ValidationError('invalid_allocation_value', 'Allocation must be non-negative integers');
    }
    total += value!;
  }
  if (total > ALLOCATION_BUDGET) {
    throw new ValidationError('allocation_budget', `Allocation budget is ${ALLOCATION_BUDGET} points`);
  }
  // The 35 cap applies to the final stat value (base + background + allocation):
  // an allocation pushing a stat over the cap is rejected, not truncated.
  const bg = BACKGROUND_DEFS[input.background]!;
  for (const key of STAT_KEYS) {
    const final = BASE_STATS[key]! + (bg.statBonuses[key] ?? 0) + (input.allocation[key] ?? 0);
    if (final > STARTING_STAT_CAP) {
      throw new ValidationError('starting_cap', `Starting stats are capped at ${STARTING_STAT_CAP}`);
    }
  }
}

export function computeStartingStats(input: CharacterInput): StatBlockLike {
  validateCharacterInput(input);
  const bg = BACKGROUND_DEFS[input.background];
  const stats = {} as StatBlockLike;
  for (const key of STAT_KEYS) {
    const base = BASE_STATS[key]!;
    const bonus = bg.statBonuses[key] ?? 0;
    const alloc = input.allocation[key] ?? 0;
    // Starting cap 35 applies to the final value (base + background + allocation).
    stats[key] = Math.min(STARTING_STAT_CAP, clampStat(base + bonus + alloc));
  }
  return stats;
}

/**
 * Hidden per-stat potentials, 40..90 with a rare-genius tail, rescaled so
 * every character's total is roughly the same (±10%, docs/balance.md 4.1).
 * Background potential bonuses and the street +3 are added on top (cap 100).
 * Deterministic for a given rng stream.
 */
export function computePotentials(input: CharacterInput, rng: () => number): Record<StatKey, number> {
  const bg = BACKGROUND_DEFS[input.background];
  const raw = {} as Record<StatKey, number>;
  let sum = 0;
  const POT_MIN = 40;
  const POT_MAX = 90;
  for (const key of STAT_KEYS) {
    const drawn = POT_MIN + rng() * (POT_MAX - POT_MIN);
    raw[key] = drawn;
    sum += drawn;
  }
  // Rescale to a fixed total so no character is systematically luckier.
  const TARGET_TOTAL = 65 * STAT_KEYS.length; // 845
  const scale = TARGET_TOTAL / sum;
  const potentials = {} as Record<StatKey, number>;
  for (const key of STAT_KEYS) {
    const scaled = Math.round(raw[key]! * scale);
    const clamped = Math.max(POT_MIN, Math.min(POT_MAX, scaled));
    const bonus = bg.potentialBonuses[key] ?? 0;
    potentials[key] = Math.min(100, clamped + bonus);
  }
  return potentials;
}

/** Deterministic RNG for character generation, seeded by user id + salt. */
export function characterRng(userId: number, salt: string): () => number {
  return mulberry32(hashSeed(`${userId}:character:${salt}`));
}

/** FNV-1a hash of a string, used to build RNG seeds. */
export function hashSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
