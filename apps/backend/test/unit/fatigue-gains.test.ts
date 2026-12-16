import { describe, it, expect } from 'vitest';
import {
  fatigueAfterRecovery,
  fatigueAfterSparring,
  fatigueAfterTraining,
  fatigueFactor,
  applyIdleDays,
  addDays,
  daysBetween,
  INTENSITY,
  DAILY_FATIGUE_DECAY,
  SKIP_FORM_FLOOR,
} from '../../src/domain/fatigue.js';
import { gainForStat, potentialFactor } from '../../src/domain/training.js';
import { styleSynergy } from '../../src/domain/stats.js';

describe('fatigue (docs/balance.md 4.2)', () => {
  it('adds intensity scaled by endurance', () => {
    // intensity 25, endurance 25 -> 25 * (1 - 25/200) = 21.875 -> +22
    expect(fatigueAfterTraining(0, INTENSITY.medium, 25)).toBe(22);
    // high endurance softens the load
    expect(fatigueAfterTraining(0, INTENSITY.medium, 100)).toBe(13);
  });

  it('heavy training on low endurance loads ~41 points', () => {
    expect(fatigueAfterTraining(0, INTENSITY.heavy, 25)).toBe(39);
  });

  it('sparring adds 15 on top of the medium-intensity load', () => {
    const base = fatigueAfterTraining(0, INTENSITY.medium, 25);
    const sparring = fatigueAfterSparring(0, 25);
    expect(sparring - base).toBe(15);
  });

  it('recovery removes 45 and never goes below 0', () => {
    expect(fatigueAfterRecovery(80)).toBe(35);
    expect(fatigueAfterRecovery(10)).toBe(0);
  });

  it('clamps at 100', () => {
    expect(fatigueAfterTraining(95, INTENSITY.heavy, 25)).toBe(100);
  });

  it('fatigue factor follows 1 - 0.6 * fatigue/100', () => {
    expect(fatigueFactor(0)).toBe(1);
    expect(fatigueFactor(50)).toBe(0.7);
    expect(fatigueFactor(100)).toBe(0.4);
  });

  it('daily decay is 10 points per idle day', () => {
    const idle = applyIdleDays({ fatigue: 60, form: 100, skippedDays: 0 }, 2, '2025-01-01', null);
    expect(idle.fatigue).toBe(60 - 2 * DAILY_FATIGUE_DECAY);
  });
});

describe('idle days: skip penalties (docs/balance.md 4.2)', () => {
  it('form drops only after 3+ skipped days and never below 85', () => {
    const idle = applyIdleDays({ fatigue: 0, form: 100, skippedDays: 0 }, 2, '2025-01-01', null);
    expect(idle.form).toBe(100); // skip streak 2 < 3
    const idle3 = applyIdleDays({ fatigue: 0, form: 100, skippedDays: 0 }, 3, '2025-01-01', null);
    expect(idle3.form).toBe(95);
    const idle5 = applyIdleDays({ fatigue: 0, form: 100, skippedDays: 0 }, 5, '2025-01-01', null);
    expect(idle5.form).toBe(SKIP_FORM_FLOOR); // floor, not below
  });

  it('injured days cost form -5/day without the 85 floor', () => {
    // Injured until 2025-01-04; idle 5 days from 2025-01-01.
    const idle = applyIdleDays(
      { fatigue: 0, form: 100, skippedDays: 0 },
      5,
      '2025-01-01',
      '2025-01-04',
    );
    expect(idle.form).toBe(80); // 4 injured days x -5, day 5 is a skip
  });

  it('resets after an action: fresh skip streak', () => {
    const idle = applyIdleDays({ fatigue: 0, form: 100, skippedDays: 0 }, 1, '2025-01-01', null);
    expect(idle.skippedDays).toBe(1);
  });
});

describe('date helpers', () => {
  it('addDays and daysBetween work in UTC', () => {
    expect(addDays('2025-01-31', 1)).toBe('2025-02-01');
    expect(daysBetween('2025-01-01', '2025-01-04')).toBe(3);
  });
});

describe('training gains (docs/balance.md 4.2)', () => {
  it('potential factor: fresh stat is 1.0, ceiling never below 0.15', () => {
    expect(potentialFactor(70, 0)).toBeCloseTo(1);
    expect(potentialFactor(70, 70)).toBe(0.15);
    expect(potentialFactor(70, 35)).toBeCloseTo(Math.pow(0.5, 0.6));
  });

  it('gain composes all factors', () => {
    const gain = gainForStat(1.0, {
      potential: 100,
      earned: 0,
      fatigue: 0,
      styleSynergy: 1.2,
      gymFactor: 1.1,
      baseGainMult: 1,
      variance: 1,
    });
    expect(gain).toBeCloseTo(1.32);
  });

  it('sparring mult 1.5 vs training 1.0', () => {
    const base = { potential: 100, earned: 0, fatigue: 0, styleSynergy: 1, gymFactor: 1, variance: 1 };
    expect(gainForStat(1, { ...base, baseGainMult: 1.5 })).toBeCloseTo(1.5 * gainForStat(1, { ...base, baseGainMult: 1 }));
  });

  it('style synergy: striker 1.2 on striking, 0.8 otherwise; balanced 1.0', () => {
    expect(styleSynergy(1, 'punch_power')).toBe(1.2);
    expect(styleSynergy(1, 'td')).toBe(0.8);
    expect(styleSynergy(2, 'td')).toBe(1.2);
    expect(styleSynergy(2, 'punch_power')).toBe(0.8);
    expect(styleSynergy(3, 'punch_power')).toBe(1.0);
    expect(styleSynergy(3, 'td')).toBe(1.0);
  });
});
