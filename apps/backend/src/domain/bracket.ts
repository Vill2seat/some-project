import { mulberry32 } from '@mma-league/engine';

/**
 * Bracket generation (docs/balance.md 4.7, docs/vision.md 1.3):
 * power-of-two grid 16/32/64/128, snake seeding by Elo buckets so the top
 * seeds cannot meet before round 3, random order inside a bucket, BYE for
 * unfilled slots (bots fill first when enabled).
 */

export interface SeededEntrant {
  playerId: number;
  mmr: number;
}

export interface FirstRoundPair {
  matchSlot: number;
  playerA: number | null;
  playerB: number | null;
  isBye: boolean;
}

/** Allowed grid sizes (docs/roadmap.md stage 2: power-of-two 16/32/64/128). */
export const MIN_BRACKET = 16;
export const MAX_BRACKET = 128;
/** Elo bucket size for seeding: the top 8 can never meet before round 3. */
export const SEED_BUCKET_SIZE = 8;

export function bracketRounds(size: number): number {
  return Math.round(Math.log2(size));
}

/**
 * Final place of a fighter eliminated in `roundLost` of a `size` grid:
 * the top place of the bucket they share with the other round losers.
 * Size 16: round 1 -> 9, round 2 -> 5, semifinal -> 3, final -> 2;
 * the champion is always place 1.
 */
export function placeForLoser(size: number, roundLost: number): number {
  return size / 2 ** roundLost + 1;
}

/**
 * Standard tournament slot order produced by recursive mirroring of seeds.
 * For size 8: [1,8,4,5,2,7,3,6] — seed 1 meets seed 8, top-2 seeds meet only
 * in the final, top-4 not before round 2.
 */
export function snakeSlotOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const mirrored: number[] = [];
    const n = order.length * 2 + 1;
    for (const seed of order) {
      mirrored.push(seed, n - seed);
    }
    order = mirrored;
  }
  return order;
}

/**
 * Assign seed numbers: sort by MMR desc, then snake-distribute into bracket
 * slots. Within each Elo bucket the order is shuffled with the season's seeded
 * RNG (docs/balance.md 4.7), so bucket composition is fixed but pairing inside
 * it is not trivially predictable.
 */
export function assignSeedNumbers(
  entrants: SeededEntrant[],
  rngSalt: string,
): { playerId: number; seedNumber: number }[] {
  const sorted = [...entrants].sort((a, b) => b.mmr - a.mmr);
  const rng = mulberry32(hashString(`${sorted.length}:seed:${rngSalt}`));
  const buckets: SeededEntrant[][] = [];
  for (let i = 0; i < sorted.length; i += SEED_BUCKET_SIZE) {
    const bucket = sorted.slice(i, i + SEED_BUCKET_SIZE);
    // Fisher-Yates inside the bucket.
    for (let j = bucket.length - 1; j > 0; j--) {
      const k = Math.floor(rng() * (j + 1));
      [bucket[j], bucket[k]] = [bucket[k]!, bucket[j]!];
    }
    buckets.push(bucket);
  }
  const flat = buckets.flat();
  return flat.map((e, i) => ({ playerId: e.playerId, seedNumber: i + 1 }));
}

/**
 * Build the first-round pairs from seed numbers (1-based).
 * `filled` maps seedNumber -> playerId (players + bots); seeds beyond it are
 * BYE slots. Returns exactly size/2 pairs.
 */
export function buildFirstRound(
  seedToPlayer: Map<number, number>,
  size: number,
): FirstRoundPair[] {
  const order = snakeSlotOrder(size);
  const pairs: FirstRoundPair[] = [];
  for (let slot = 0; slot < size / 2; slot++) {
    const seedA = order[slot * 2]!;
    const seedB = order[slot * 2 + 1]!;
    const a = seedToPlayer.get(seedA) ?? null;
    const b = seedToPlayer.get(seedB) ?? null;
    pairs.push({
      matchSlot: slot,
      playerA: a,
      playerB: b,
      // BYE only when a slot has no entrant at all (bots disabled/exhausted).
      isBye: a === null || b === null,
    });
  }
  return pairs;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
