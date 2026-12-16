/**
 * Fatigue and idle-day math (docs/balance.md 4.2). Pure functions.
 *
 * Intensity: light 10, medium 25, heavy 45. Recovery: −45. Daily decay: −10.
 * Skipping 3+ days in a row softens form (floor 85); injured days cost
 * form −5/day (floor 0) instead of the skip penalty.
 */

export const INTENSITY = { light: 10, medium: 25, heavy: 45 } as const;
export const SPARRING_INTENSITY = INTENSITY.medium;
export const SPARRING_EXTRA_FATIGUE = 15;
export const RECOVERY_FATIGUE_RELIEF = 45;
export const DAILY_FATIGUE_DECAY = 10;
export const SKIP_FORM_PENALTY = 5;
export const SKIP_FORM_FLOOR = 85;
export const INJURY_FORM_PENALTY = 5;

export function clampFatigue(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** docs/balance.md 4.2: fatigue ∈ 0..100 dulls gains (1 at rest, 0.4 at 100). */
export function fatigueFactor(fatigue: number): number {
  return 1 - 0.6 * (Math.max(0, Math.min(100, fatigue)) / 100);
}

export function fatigueAfterTraining(fatigue: number, intensity: number, endurance: number): number {
  return clampFatigue(fatigue + intensity * (1 - endurance / 200));
}

export function fatigueAfterSparring(fatigue: number, endurance: number): number {
  return clampFatigue(
    fatigue + SPARRING_INTENSITY * (1 - endurance / 200) + SPARRING_EXTRA_FATIGUE,
  );
}

export function fatigueAfterRecovery(fatigue: number): number {
  return clampFatigue(fatigue - RECOVERY_FATIGUE_RELIEF);
}

export interface IdleState {
  fatigue: number;
  form: number;
  skippedDays: number;
}

/**
 * Apply idle days lazily: daily fatigue decay, skip streak and form penalties.
 * `injuryUntil` — ISO date until which the player is injured (inclusive);
 * injured days apply the injury form penalty, other idle days the skip penalty.
 */
export function applyIdleDays(
  state: IdleState,
  elapsedDays: number,
  lastActionDate: string | null,
  injuryUntil: string | null,
): IdleState {
  let { fatigue, form, skippedDays } = state;
  for (let d = 1; d <= elapsedDays; d++) {
    fatigue = Math.max(0, fatigue - DAILY_FATIGUE_DECAY);
    // Day 1 of idleness still belongs to the injury incurred by the last
    // action (injury_until is inclusive, matching the shown days_left).
    const date = addDays(lastActionDate ?? '', d - 1);
    if (injuryUntil && date <= injuryUntil) {
      form = Math.max(0, form - INJURY_FORM_PENALTY);
    } else {
      skippedDays += 1;
      if (skippedDays >= 3) {
        form = Math.max(SKIP_FORM_FLOOR, form - SKIP_FORM_PENALTY);
      }
    }
  }
  return { fatigue, form, skippedDays };
}

/** ISO date (UTC) arithmetic: add n days to a YYYY-MM-DD string. */
export function addDays(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** Whole days between two ISO dates (b - a). */
export function daysBetween(aIso: string, bIso: string): number {
  const a = Date.parse(`${aIso}T00:00:00Z`);
  const b = Date.parse(`${bIso}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** UTC calendar date string of a timestamp. */
export function utcDateOf(timestamp: Date): string {
  return timestamp.toISOString().slice(0, 10);
}

/**
 * Form a fighter brings into a tournament bout (docs/balance.md: fights on
 * injury days are fought with a form penalty). The lazy idle-day penalty has
 * usually already been applied by actions; the fight side only guarantees a
 * clamped 0..100 value and, when the fighter is still inside the injury
 * window on bout day, one extra INJURY_FORM_PENALTY (not compounded).
 */
export function clampFormForFight(form: number, injuredToday = false): number {
  const clamped = Math.max(0, Math.min(100, Math.round(form)));
  if (!injuredToday) return clamped;
  return Math.max(0, clamped - INJURY_FORM_PENALTY);
}
