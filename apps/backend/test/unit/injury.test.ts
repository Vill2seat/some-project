import { describe, it, expect } from 'vitest';
import {
  BACK_TO_BACK_MULT,
  BREAKDOWN_ACTIONS,
  INJURY_BASE,
  SPARRING_INJURY_MULT,
  inexperienceFactor,
  injuryProbability,
  intensityFactor,
  isOverload,
  loadFactor,
  monotonyFactor,
  normalInjuryDays,
  overloadInjuryDays,
} from '../../src/domain/injury.js';

describe('injury model (docs/balance.md 4.2)', () => {
  it('base case is INJURY_BASE (medium intensity, fresh, experienced, load 1)', () => {
    const p = injuryProbability({
      intensity: 25,
      sameTrainingStreak: 1,
      seqInDay: 1,
      avgStat: 50,
      careerActions: 100,
      isSparring: false,
      sparringYesterday: false,
    });
    expect(p).toBeCloseTo(INJURY_BASE);
  });

  it('monotony grows with the same-training streak and caps at 3', () => {
    expect(monotonyFactor(1)).toBe(1);
    expect(monotonyFactor(2)).toBe(1.25);
    expect(monotonyFactor(5)).toBe(2);
    expect(monotonyFactor(100)).toBe(3);
  });

  it('load grows 0.35 per extra action in a day', () => {
    expect(loadFactor(1)).toBe(1);
    expect(loadFactor(4)).toBeCloseTo(1 + 0.35 * 3);
  });

  it('inexperience doubles risk only for weak and green players', () => {
    expect(inexperienceFactor(30, 10)).toBe(2.0);
    expect(inexperienceFactor(30, 100)).toBe(1.0);
    expect(inexperienceFactor(50, 10)).toBe(1.0);
  });

  it('intensity factors: light 0.6, medium 1.0, heavy 1.8', () => {
    expect(intensityFactor(10)).toBe(0.6);
    expect(intensityFactor(25)).toBe(1.0);
    expect(intensityFactor(45)).toBe(1.8);
  });

  it('sparring multiplies risk by 3, back_to_back adds another 1.5', () => {
    const base = {
      intensity: 25,
      sameTrainingStreak: 1,
      seqInDay: 1,
      avgStat: 50,
      careerActions: 100,
    };
    const pTraining = injuryProbability({ ...base, isSparring: false, sparringYesterday: false });
    const pSparring = injuryProbability({ ...base, isSparring: true, sparringYesterday: false });
    const pSparringB2B = injuryProbability({ ...base, isSparring: true, sparringYesterday: true });
    expect(pSparring / pTraining).toBe(SPARRING_INJURY_MULT);
    expect(pSparringB2B / pSparring).toBe(BACK_TO_BACK_MULT);
  });

  it('overload triggers on 4+ actions per day or fatigue above 90', () => {
    expect(isOverload(1, 50)).toBe(false);
    expect(isOverload(BREAKDOWN_ACTIONS, 50)).toBe(true);
    expect(isOverload(1, 91)).toBe(true);
    expect(isOverload(1, 90)).toBe(false);
  });

  it('normal injury duration is 2..4 days with 50/30/20 weights', () => {
    expect(normalInjuryDays(0.1)).toBe(2);
    expect(normalInjuryDays(0.6)).toBe(3);
    expect(normalInjuryDays(0.9)).toBe(4);
  });

  it('overload duration is 5..10 days weighted toward 10', () => {
    const counts = new Map<number, number>();
    for (let i = 0; i < 10_000; i++) {
      const roll = (i % 1000) / 1000;
      const days = overloadInjuryDays(roll);
      expect(days).toBeGreaterThanOrEqual(5);
      expect(days).toBeLessThanOrEqual(10);
      counts.set(days, (counts.get(days) ?? 0) + 1);
    }
    // Distribution is skewed to the long end: 9-10 days are the most common.
    expect((counts.get(10) ?? 0) + (counts.get(9) ?? 0)).toBeGreaterThan(counts.get(5) ?? 0);
  });
});
