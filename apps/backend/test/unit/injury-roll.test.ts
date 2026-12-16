import { describe, it, expect } from 'vitest';
import { mulberry32 } from '@mma-league/engine';
import { rollInjury } from '../../src/domain/injury.js';

const base = {
  intensity: 25,
  sameTrainingStreak: 1,
  seqInDay: 1,
  avgStat: 50,
  careerActions: 100,
  isSparring: false,
  sparringYesterday: false,
  fatigueAfter: 20,
};

describe('rollInjury — deterministic severity (docs/balance.md 4.2)', () => {
  it('is deterministic for the same rng seed', () => {
    const a = rollInjury(base, mulberry32(42));
    const b = rollInjury(base, mulberry32(42));
    expect(a).toEqual(b);
  });

  it('gives a normal 2..4-day injury for a light first action', () => {
    // Find a seed where the roll triggers, then check severity bounds.
    let checked = 0;
    for (let seed = 1; seed < 5000; seed++) {
      const roll = rollInjury(base, mulberry32(seed));
      if (roll.injured) {
        checked++;
        expect(roll.days).toBeGreaterThanOrEqual(2);
        expect(roll.days).toBeLessThanOrEqual(4);
        expect(roll.overload).toBe(false);
        if (checked > 20) break;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('gives an overload 5..10-day injury at 4+ actions per day', () => {
    const ctx = { ...base, seqInDay: 4 };
    let checked = 0;
    for (let seed = 1; seed < 20000; seed++) {
      const roll = rollInjury(ctx, mulberry32(seed));
      if (roll.injured) {
        checked++;
        expect(roll.overload).toBe(true);
        expect(roll.days).toBeGreaterThanOrEqual(5);
        expect(roll.days).toBeLessThanOrEqual(10);
        if (checked > 10) break;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('gives an overload injury when fatigue is above 90', () => {
    const ctx = { ...base, fatigueAfter: 95 };
    let found = false;
    for (let seed = 1; seed < 20000 && !found; seed++) {
      const roll = rollInjury(ctx, mulberry32(seed));
      if (roll.injured) {
        found = true;
        expect(roll.overload).toBe(true);
        expect(roll.days).toBeGreaterThanOrEqual(5);
      }
    }
    expect(found).toBe(true);
  });
});
