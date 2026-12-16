import type { StatKey } from './stats.js';

/**
 * Gym bonus mechanics (docs/balance.md 4.2, vision 1.4).
 *
 *   ratio >= 70%  -> full bonus (GYM_CAP x spec modifier)
 *   ratio  < 70%  -> linear ramp from 0 up to the full bonus at 70%
 *
 * Hard cap +10%. Specialized gyms: 1.0 for "own" stats, 0.5 for "foreign"
 * stats. Universal gyms (spec = null) have no modifier. The bonus never
 * stacks above the cap with anything else.
 */

export const GYM_CAP = 0.10;
export const GYM_ACTIVITY_FULL = 0.70;

export const GYM_SPECS = {
  boxing: { id: 1 },
  wrestling: { id: 2 },
  grappling: { id: 3 },
  ofp: { id: 4 },
} as const;

export type GymSpecKey = keyof typeof GYM_SPECS;

const SPEC_OWN_STATS: Record<number, ReadonlySet<StatKey>> = {
  1: new Set<StatKey>(['punch_power', 'punch_acc']),
  2: new Set<StatKey>(['td', 'td_def', 'wrestling', 'gnp']),
  3: new Set<StatKey>(['sub', 'sub_def', 'clinch']),
  4: new Set<StatKey>(['endurance', 'speed', 'chin']),
};

export function specModifier(spec: number | null, stat: StatKey): number {
  if (spec === null) return 1.0;
  return SPEC_OWN_STATS[spec]?.has(stat) ? 1.0 : 0.5;
}

/** Bonus fraction (0..GYM_CAP) for one stat given gym activity. */
export function gymBonus(activityRatio: number, spec: number | null, stat: StatKey): number {
  const ratio = Math.max(0, Math.min(1, activityRatio));
  // vision 1.4: the gym is fully effective from 70% active members on;
  // below the threshold the bonus ramps up linearly towards it.
  const effective = ratio >= GYM_ACTIVITY_FULL ? 1 : ratio / GYM_ACTIVITY_FULL;
  return Math.min(GYM_CAP, GYM_CAP * effective * specModifier(spec, stat));
}

export function gymFactor(activityRatio: number, spec: number | null, stat: StatKey): number {
  return 1 + gymBonus(activityRatio, spec, stat);
}

/** Qualitative activity level for API responses — numbers never leave the server. */
export type ActivityLevel = 'high' | 'medium' | 'low';

export function activityLevel(activityRatio: number): ActivityLevel {
  if (activityRatio >= GYM_ACTIVITY_FULL) return 'high';
  if (activityRatio > 0) return 'medium';
  return 'low';
}

/** Qualitative bonus status for API responses. */
export type BonusStatus = 'max' | 'partial' | 'none';

export function bonusStatus(activityRatio: number, _spec: number | null): BonusStatus {
  if (activityRatio <= 0) return 'none';
  // docs/vision.md 1.4: at >= 70% active members the gym is "maxed out" —
  // its own stats (or any stat in a universal gym) get the full bonus. A
  // foreign stat in a specialized gym stays at half bonus, hence 'partial'.
  if (activityRatio >= GYM_ACTIVITY_FULL) return 'max';
  return 'partial';
}
