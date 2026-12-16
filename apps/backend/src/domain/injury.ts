/**
 * Injury model (docs/balance.md 4.2). Pure functions.
 *
 *   P_injury = INJURY_BASE × monotony × inexperience × intensity × load
 *              × (sparring ? SPARRING_INJURY_MULT × back_to_back : 1)
 *
 * Normal injury: 2..4 days (weights 50/30/20). Overload ("broken down"):
 * 5..10 days weighted toward 10, triggered by >= BREAKDOWN_ACTIONS actions
 * in one day OR fatigue > 90 at the moment of injury.
 */

export const INJURY_BASE = 0.01;
export const MONOTONY_STEP = 0.25;
export const LOAD_STEP = 0.35;
export const BREAKDOWN_ACTIONS = 4;
export const SPARRING_INJURY_MULT = 3.0;
export const BACK_TO_BACK_MULT = 1.5;
export const INEXPERIENCE_AVG_STAT = 40;
export const INEXPERIENCE_MIN_ACTIONS = 30;

/** monotony = min(3, 1 + MONOTONY_STEP × (days in a row on the same training − 1)). */
export function monotonyFactor(sameTrainingStreak: number): number {
  return Math.min(3, 1 + MONOTONY_STEP * (Math.max(1, sameTrainingStreak) - 1));
}

/** load = 1 + LOAD_STEP × (actions done today including this one − 1). */
export function loadFactor(seqInDay: number): number {
  return 1 + LOAD_STEP * (Math.max(1, seqInDay) - 1);
}

/** inexperience = 2.0 if average stat < 40 AND career actions < 30, else 1.0. */
export function inexperienceFactor(avgStat: number, careerActions: number): number {
  return avgStat < INEXPERIENCE_AVG_STAT && careerActions < INEXPERIENCE_MIN_ACTIONS ? 2.0 : 1.0;
}

/** intensity: light 0.6 / medium 1.0 / heavy 1.8. */
export function intensityFactor(intensity: number): number {
  if (intensity <= 10) return 0.6;
  if (intensity <= 25) return 1.0;
  return 1.8;
}

export interface InjuryContext {
  intensity: number;
  sameTrainingStreak: number;
  seqInDay: number;
  avgStat: number;
  careerActions: number;
  isSparring: boolean;
  sparringYesterday: boolean;
}

export function injuryProbability(ctx: InjuryContext): number {
  let p = INJURY_BASE;
  p *= monotonyFactor(ctx.sameTrainingStreak);
  p *= inexperienceFactor(ctx.avgStat, ctx.careerActions);
  p *= intensityFactor(ctx.intensity);
  p *= loadFactor(ctx.seqInDay);
  if (ctx.isSparring) {
    p *= SPARRING_INJURY_MULT;
    if (ctx.sparringYesterday) p *= BACK_TO_BACK_MULT;
  }
  return p;
}

/** Overload triggers on 4+ actions today OR fatigue above 90. */
export function isOverload(seqInDay: number, fatigue: number): boolean {
  return seqInDay >= BREAKDOWN_ACTIONS || fatigue > 90;
}

/** Normal injury duration: 2..4 days, weighted 50/30/20. */
export function normalInjuryDays(roll: number): number {
  if (roll < 0.5) return 2;
  if (roll < 0.8) return 3;
  return 4;
}

/** Overload duration: 5..10 days, weighted toward 10. */
export function overloadInjuryDays(roll: number): number {
  if (roll < 0.05) return 5;
  if (roll < 0.15) return 6;
  if (roll < 0.3) return 7;
  if (roll < 0.5) return 8;
  if (roll < 0.7) return 9;
  return 10;
}

export const INJURY_KIND_TRAINING = 1;
export const INJURY_KIND_SPARRING = 2;

/**
 * Last blocked calendar day (ISO, inclusive) for an injury of `days` days
 * incurred today. docs/balance.md 4.2 counts blocked days exactly: a 2-day
 * injury blocks today and tomorrow only. Everything that shows days_left or
 * checks the block (today <= injury_until) must go through this, so the
 * actual lock always matches the rolled duration.
 */
export function injuryUntilFrom(todayIso: string, days: number): string {
  const d = Math.max(1, Math.round(days));
  const dt = new Date(`${todayIso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + d - 1);
  return dt.toISOString().slice(0, 10);
}

export interface InjuryRollContext {
  intensity: number;
  sameTrainingStreak: number;
  seqInDay: number;
  avgStat: number;
  careerActions: number;
  isSparring: boolean;
  sparringYesterday: boolean;
  /** Fatigue right after the action that rolls the injury. */
  fatigueAfter: number;
}

export interface InjuryRoll {
  injured: boolean;
  overload: boolean;
  days: number;
}

/**
 * One deterministic injury decision from an action's RNG stream: first the
 * probability roll, then the severity (overload when 4+ actions today or
 * fatigue > 90). Deterministic for a given rng sequence.
 */
export function rollInjury(ctx: InjuryRollContext, rng: () => number): InjuryRoll {
  const p = injuryProbability({
    intensity: ctx.intensity,
    sameTrainingStreak: ctx.sameTrainingStreak,
    seqInDay: ctx.seqInDay,
    avgStat: ctx.avgStat,
    careerActions: ctx.careerActions,
    isSparring: ctx.isSparring,
    sparringYesterday: ctx.sparringYesterday,
  });
  if (rng() >= p) return { injured: false, overload: false, days: 0 };
  const overload = isOverload(ctx.seqInDay, ctx.fatigueAfter);
  const days = overload ? overloadInjuryDays(rng()) : normalInjuryDays(rng());
  return { injured: true, overload, days };
}
