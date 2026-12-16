import type { StatKey } from './stats.js';
import { fatigueFactor } from './fatigue.js';

// Re-exported for callers that treat the whole gain formula as one unit.
export { fatigueFactor };

/**
 * Daily training gain formula (docs/balance.md 4.2). Pure functions.
 *
 *   gain(stat) = base_gain × weight × potential_factor × fatigue_factor
 *                × style_synergy × gym_factor × random(0.85..1.15)
 *
 * Fractions are kept in stat_history; integer stats move once the earned
 * total crosses whole points (see dailyActionService).
 */

export const BASE_GAIN = 1.0;
export const GAIN_VARIANCE_MIN = 0.85;
export const GAIN_VARIANCE_MAX = 1.15;

/** docs/balance.md 4.2: growth slows toward the ceiling but never stops. */
export function potentialFactor(potential: number, earned: number): number {
  const ratio = Math.max(0, Math.min(1, earned / Math.max(1, potential)));
  return Math.max(0.15, Math.pow(1 - ratio, 0.6));
}

export interface GainContext {
  potential: number;
  earned: number;
  fatigue: number;
  styleSynergy: number;
  gymFactor: number;
  baseGainMult: number;
  /** Uniform random in [0.85, 1.15] drawn from the action's seeded stream. */
  variance: number;
}

export function gainForStat(weight: number, ctx: GainContext): number {
  return (
    BASE_GAIN *
    ctx.baseGainMult *
    weight *
    potentialFactor(ctx.potential, ctx.earned) *
    fatigueFactor(ctx.fatigue) *
    ctx.styleSynergy *
    ctx.gymFactor *
    ctx.variance
  );
}

/** Effect weights from a training row, keyed by stat. */
export function effectsOf(effects: Record<string, number>): Partial<Record<StatKey, number>> {
  return effects as Partial<Record<StatKey, number>>;
}
