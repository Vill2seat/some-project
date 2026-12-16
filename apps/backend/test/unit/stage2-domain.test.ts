import { describe, it, expect } from 'vitest';
import { generateBots, nextPowerOfTwo } from '../../src/domain/bots.js';
import {
  snakeSlotOrder,
  assignSeedNumbers,
  buildFirstRound,
  bracketRounds,
  SEED_BUCKET_SIZE,
} from '../../src/domain/bracket.js';
import {
  dueRoundOnDate,
  lastDayOfSeason,
  phaseAt,
  seasonNumberOf,
  seasonStart,
} from '../../src/domain/season.js';

// ---------- bots ----------

describe('bot roster (vision 1.3: honest filler bots)', () => {
  it('is deterministic for a given season and salt', () => {
    const a = generateBots(20261, 'salt', 8);
    const b = generateBots(20261, 'salt', 8);
    expect(a).toEqual(b);
  });

  it('differs across seasons', () => {
    const a = generateBots(20261, 'salt', 4);
    const b = generateBots(20262, 'salt', 4);
    expect(a).not.toEqual(b);
  });

  it('builds beginner-like fighters: stats within caps, unique names, MMR near 1000', () => {
    const bots = generateBots(20261, 'salt', 128);
    const names = new Set(bots.map((x) => x.name));
    expect(names.size).toBe(128);
    for (const bot of bots) {
      for (const value of Object.values(bot.stats)) {
        expect(value).toBeGreaterThanOrEqual(15);
        expect(value).toBeLessThanOrEqual(35);
      }
      expect(bot.mmr).toBeGreaterThanOrEqual(900);
      expect(bot.mmr).toBeLessThanOrEqual(1100);
      expect(bot.form).toBe(100);
      expect(bot.traits.length).toBeLessThanOrEqual(2);
    }
  });
});

describe('nextPowerOfTwo', () => {
  it('picks the allowed grid sizes and refuses overflow loudly', () => {
    expect(nextPowerOfTwo(1)).toBe(16);
    expect(nextPowerOfTwo(16)).toBe(16);
    expect(nextPowerOfTwo(17)).toBe(32);
    expect(nextPowerOfTwo(33)).toBe(64);
    expect(nextPowerOfTwo(65)).toBe(128);
    expect(nextPowerOfTwo(128)).toBe(128);
    // Audit fix: no silent clamping past MAX_BRACKET — entrants 129+ must
    // never vanish from the grid, the close fails with bracket_overflow.
    expect(() => nextPowerOfTwo(129)).toThrow(/bracket_overflow/);
    expect(() => nextPowerOfTwo(500)).toThrow(/bracket_overflow/);
  });
});

// ---------- bracket ----------

describe('snake seeding and first round', () => {
  it('snakeSlotOrder pairs seed 1 vs last, top-2 seeds meet only in the final', () => {
    expect(snakeSlotOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    const order = snakeSlotOrder(16);
    expect(order).toHaveLength(16);
    // Seeds 1 and 2 sit on opposite halves of the grid.
    expect(order[0]).toBe(1);
    expect(order[8]).toBe(2);
  });

  it('assignSeedNumbers is deterministic and shuffles only within buckets', () => {
    const entrants = Array.from({ length: 32 }, (_, i) => ({ playerId: i + 1, mmr: 1000 - i }));
    const first = assignSeedNumbers(entrants, 's');
    const second = assignSeedNumbers(entrants, 's');
    expect(first).toEqual(second);
    // The first bucket (top 8 by MMR) occupies seeds 1..8 in some order.
    const top8 = new Set(first.slice(0, SEED_BUCKET_SIZE).map((s) => s.playerId));
    expect(top8).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8]));
    // Seed numbers are a permutation of 1..n.
    const nums = first.map((s) => s.seedNumber).sort((a, b) => a - b);
    expect(nums).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
  });

  it('buildFirstRound creates size/2 pairs with BYE for empty slots', () => {
    const seedToPlayer = new Map<number, number>();
    for (let s = 1; s <= 10; s++) seedToPlayer.set(s, 100 + s); // only 10 of 16 entrants
    const pairs = buildFirstRound(seedToPlayer, 16);
    expect(pairs).toHaveLength(8);
    const byes = pairs.filter((p) => p.isBye);
    // Seeds 11..16 are missing; per the snake order that empties 6 pairs,
    // only (8 vs 9) and (7 vs 10) are full.
    expect(byes.length).toBe(6);
    for (const pair of pairs) {
      if (pair.isBye) expect(pair.playerA === null || pair.playerB === null).toBe(true);
      else expect(pair.playerA).not.toBeNull();
    }
    // Seed 1 always plays in slot 0 against seed 16 (BYE here).
    expect(pairs[0]!.playerA).toBe(101);
  });

  it('bracketRounds follows log2', () => {
    expect(bracketRounds(16)).toBe(4);
    expect(bracketRounds(128)).toBe(7);
  });
});

// ---------- season calendar ----------

describe('season calendar (vision 1.3)', () => {
  it('season number is year*12+month and seasons start on the 1st', () => {
    expect(seasonNumberOf(new Date(Date.UTC(2026, 6, 15)))).toBe(2026 * 12 + 6);
    const start = seasonStart(2026 * 12 + 6);
    expect(start.toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });

  it('phase table: registration <= 20, tactics 21..24, rounds >= 25', () => {
    expect(phaseAt(new Date(Date.UTC(2026, 6, 1)))).toBe('registration');
    expect(phaseAt(new Date(Date.UTC(2026, 6, 20)))).toBe('registration');
    expect(phaseAt(new Date(Date.UTC(2026, 6, 21)))).toBe('tactics');
    expect(phaseAt(new Date(Date.UTC(2026, 6, 24)))).toBe('tactics');
    expect(phaseAt(new Date(Date.UTC(2026, 6, 25)))).toBe('rounds');
  });

  it('rounds are due one per day from day 25, with catch-up on the last day', () => {
    const season = 2026 * 12 + 6; // July, 31 days
    expect(dueRoundOnDate(new Date(Date.UTC(2026, 6, 24)), season, 0, 7)).toBeNull();
    expect(dueRoundOnDate(new Date(Date.UTC(2026, 6, 25)), season, 0, 7)).toBe(1);
    expect(dueRoundOnDate(new Date(Date.UTC(2026, 6, 26)), season, 1, 7)).toBe(2);
    // Round already done -> next one only on its own day.
    expect(dueRoundOnDate(new Date(Date.UTC(2026, 6, 26)), season, 2, 7)).toBeNull();
    // Catch-up: on the last day everything remaining is due.
    expect(lastDayOfSeason(season)).toBe(31);
    expect(dueRoundOnDate(new Date(Date.UTC(2026, 7, 0)), season, 5, 7)).toBe(6);
  });
});
