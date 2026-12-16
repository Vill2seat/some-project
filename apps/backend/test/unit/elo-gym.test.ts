import { describe, it, expect } from 'vitest';
import {
  ELO_K_GAMES_THRESHOLD,
  ELO_K_NORMAL,
  ELO_K_START,
  FINAL_MULT,
  PLAYOFF_ROUND_MULT,
  eloDelta,
  expectedScore,
} from '../../src/domain/elo.js';
import {
  GYM_CAP,
  activityLevel,
  bonusStatus,
  gymBonus,
  gymFactor,
  GYM_ACTIVITY_FULL,
  specModifier,
} from '../../src/domain/gym.js';

describe('Elo (docs/balance.md 4.7)', () => {
  it('equal ratings expect 0.5', () => {
    expect(expectedScore(1000, 1000)).toBe(0.5);
  });

  it('a 400-point gap expects ~0.91', () => {
    expect(expectedScore(1400, 1000)).toBeCloseTo(1 / (1 + 10 ** -1), 4);
  });

  it('K is 32 for the first 20 fights, then 16', () => {
    expect(eloDelta(1000, 1000, 1, 0)).toBe(ELO_K_START / 2);
    expect(eloDelta(1000, 1000, 1, ELO_K_GAMES_THRESHOLD - 1)).toBe(ELO_K_START / 2);
    expect(eloDelta(1000, 1000, 1, ELO_K_GAMES_THRESHOLD)).toBe(ELO_K_NORMAL / 2);
  });

  it('beating an equal opponent gains K/2; losing drops K/2', () => {
    expect(eloDelta(1000, 1000, 1, 100)).toBe(8);
    expect(eloDelta(1000, 1000, 0, 100)).toBe(-8);
    expect(eloDelta(1000, 1000, 0.5, 100)).toBe(0);
  });

  it('beating a much weaker opponent yields a small gain', () => {
    const delta = eloDelta(1400, 1000, 1, 100);
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThan(2);
  });

  it('losing to a much weaker opponent hurts a lot', () => {
    const delta = eloDelta(1400, 1000, 0, 100);
    expect(delta).toBeLessThan(-14);
  });

  it('playoff and final multipliers scale K', () => {
    expect(eloDelta(1000, 1000, 1, 100, PLAYOFF_ROUND_MULT)).toBe(10);
    expect(eloDelta(1000, 1000, 1, 100, FINAL_MULT)).toBe(12);
  });
});

describe('gym bonus (docs/balance.md 4.2, vision 1.4)', () => {
  it('caps at +10%', () => {
    expect(gymBonus(1, null, 'punch_power')).toBe(GYM_CAP);
    expect(gymFactor(1, null, 'punch_power')).toBe(1.1);
  });

  it('scales with activity: dead gym gives nothing', () => {
    expect(gymBonus(0, null, 'td')).toBe(0);
    // Below the 70% threshold the bonus ramps linearly towards the cap.
    expect(gymBonus(0.5, null, 'td')).toBeCloseTo(GYM_CAP * (0.5 / GYM_ACTIVITY_FULL));
  });

  it('reaches the full bonus from 70% activity on (vision 1.4 boundary)', () => {
    // Just below the threshold: still partial.
    expect(gymBonus(0.69, null, 'punch_power')).toBeLessThan(GYM_CAP);
    expect(bonusStatus(0.69, null)).toBe('partial');
    // At the threshold: full bonus.
    expect(gymBonus(0.70, null, 'punch_power')).toBe(GYM_CAP);
    expect(gymFactor(0.70, null, 'punch_power')).toBe(1.1);
    expect(bonusStatus(0.70, null)).toBe('max');
    // Beyond the threshold: stays at the cap, never stacks above it.
    expect(gymBonus(1, null, 'punch_power')).toBe(GYM_CAP);
    expect(bonusStatus(1, null)).toBe('max');
  });

  it('specialized gym: full bonus for own stats, half for foreign ones', () => {
    expect(specModifier(1, 'punch_power')).toBe(1.0); // boxing spec
    expect(specModifier(1, 'td')).toBe(0.5);
    expect(specModifier(2, 'wrestling')).toBe(1.0);
    expect(specModifier(3, 'sub')).toBe(1.0);
    expect(specModifier(4, 'endurance')).toBe(1.0);
    expect(specModifier(null, 'td')).toBe(1.0); // universal gym
  });

  it('bonus never exceeds the cap even for an own-stat spec', () => {
    expect(gymBonus(1, 2, 'wrestling')).toBe(GYM_CAP);
    expect(gymBonus(1, 2, 'sub')).toBeCloseTo(GYM_CAP / 2);
  });

  it('qualitative activity and bonus levels for API responses', () => {
    expect(activityLevel(0)).toBe('low');
    expect(activityLevel(0.4)).toBe('medium');
    expect(activityLevel(0.7)).toBe('high');
    expect(bonusStatus(0, null)).toBe('none');
    expect(bonusStatus(0.5, 1)).toBe('partial');
    expect(bonusStatus(1, 1)).toBe('max');
  });
});
