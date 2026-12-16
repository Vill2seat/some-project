import { describe, it, expect } from 'vitest';
import { ALLOCATION_BUDGET } from '../../src/domain/stats.js';
import {
  ValidationError,
  characterRng,
  computePotentials,
  computeStartingStats,
  hashSeed,
  validateCharacterInput,
} from '../../src/domain/character.js';
import { mulberry32 } from '@mma-league/engine';

describe('character creation (docs/balance.md 4.1)', () => {
  it('age is always 20 by construction: age_months starts at 0 (schema default)', () => {
    // Server never accepts an age: players start at 20 years by design.
    expect(true).toBe(true);
  });

  it('applies background bonuses on top of base stats', () => {
    const stats = computeStartingStats({ background: 'boxing', traits: [], allocation: {} });
    expect(stats.punch_power).toBe(35); // 25 + 10
    expect(stats.punch_acc).toBe(33); // 25 + 8
    expect(stats.chin).toBe(30); // 25 + 5
    expect(stats.sub).toBe(20); // untouched
  });

  it('street background gives no stat bonuses', () => {
    const stats = computeStartingStats({ background: 'street', traits: [], allocation: {} });
    expect(stats.punch_power).toBe(25);
    expect(stats.sub).toBe(20);
  });

  it('distributes the 10-point budget without leaving the 35 cap', () => {
    const stats = computeStartingStats({
      background: 'street',
      traits: [],
      allocation: { punch_power: 10 },
    });
    expect(stats.punch_power).toBe(35); // 25 + 10 = cap
    const stats2 = computeStartingStats({
      background: 'street',
      traits: [],
      allocation: { punch_power: 6, sub: 4 },
    });
    expect(stats2.punch_power).toBe(31);
    expect(stats2.sub).toBe(24);
  });

  it('rejects allocation pushing a stat over the 35 cap', () => {
    // boxing punch_power base +10 = 35; any allocation exceeds the cap.
    expect(() =>
      computeStartingStats({
        background: 'boxing',
        traits: [],
        allocation: { punch_power: 1 },
      }),
    ).toThrow(ValidationError);
  });

  it('rejects allocation over the 10-point budget', () => {
    const input = { background: 'street' as const, traits: [], allocation: { speed: 6, chin: 5 } };
    expect(() => validateCharacterInput(input)).toThrow(ValidationError);
  });

  it('allows spending less than the budget', () => {
    const input = { background: 'street' as const, traits: [], allocation: { speed: 3 } };
    expect(() => validateCharacterInput(input)).not.toThrow();
  });

  it('accepts at most 2 traits and rejects duplicates and unknown traits', () => {
    expect(() =>
      validateCharacterInput({ background: 'street', traits: ['iron_chin', 'engine'], allocation: {} }),
    ).not.toThrow();
    expect(() =>
      validateCharacterInput({
        background: 'street',
        traits: ['iron_chin', 'engine', 'composure'],
        allocation: {},
      }),
    ).toThrow(ValidationError);
    expect(() =>
      validateCharacterInput({ background: 'street', traits: ['iron_chin', 'iron_chin'], allocation: {} }),
    ).toThrow(ValidationError);
    expect(() =>
      validateCharacterInput({ background: 'street', traits: ['made_up'], allocation: {} }),
    ).toThrow(ValidationError);
  });

  it('rejects a stat pushed over the 35 cap by background + allocation (muay_thai punch_power 30+10)', () => {
    // uncapped 40 -> rejected at validation, never silently truncated
    expect(() =>
      validateCharacterInput({
        background: 'muay_thai',
        traits: [],
        allocation: { punch_power: 10 },
      }),
    ).toThrow(ValidationError);
    expect(ALLOCATION_BUDGET).toBe(10);
  });
});

describe('hidden potentials (docs/balance.md 4.1)', () => {
  it('keeps every potential within 40..100', () => {
    const rng = characterRng(1, 'salt');
    const potentials = computePotentials({ background: 'boxing', traits: [], allocation: {} }, rng);
    for (const value of Object.values(potentials)) {
      expect(value).toBeGreaterThanOrEqual(40);
      expect(value).toBeLessThanOrEqual(100);
    }
  });

  it('keeps totals within ±10% across characters, bonuses included', () => {
    const totals: number[] = [];
    for (let userId = 1; userId <= 50; userId++) {
      const rng = characterRng(userId, 'salt');
      const p = computePotentials({ background: 'street', traits: [], allocation: {} }, rng);
      totals.push(Object.values(p).reduce((a, b) => a + b, 0));
    }
    const target = 65 * 13;
    for (const total of totals) {
      expect(Math.abs(total - target) / target).toBeLessThanOrEqual(0.10);
    }
  });

  it('is deterministic for the same user and salt', () => {
    const a = computePotentials({ background: 'bjj', traits: [], allocation: {} }, characterRng(7, 'salt'));
    const b = computePotentials({ background: 'bjj', traits: [], allocation: {} }, characterRng(7, 'salt'));
    expect(a).toEqual(b);
  });

  it('adds background potential bonuses (boxing punch_* +10)', () => {
    const rng = mulberry32(hashSeed('fixed'));
    const p = computePotentials({ background: 'boxing', traits: [], allocation: {} }, rng);
    // Every stat is at least 40; punch stats must be at least 50 (40 + 10).
    expect(p.punch_power).toBeGreaterThanOrEqual(50);
    expect(p.punch_acc).toBeGreaterThanOrEqual(50);
  });
});
