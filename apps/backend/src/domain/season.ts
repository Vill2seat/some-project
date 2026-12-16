/**
 * Season calendar (docs/vision.md 1.3 tournament table). Pure functions, UTC.
 *
 *   season number  = year * 12 + monthIndex  (monotonic, unique per month)
 *   days  1..20    registration open (window ~1 month, closes hard)
 *   days 21..24    registration locked; tactics may be chosen once until the
 *                  end of day 24 (not chosen -> default tactics)
 *   day  25..      rounds of the grid, one per day; if the grid needs more
 *                  days than the month has left, catch-up happens on the
 *                  last day
 *   final day      champion, belt, hall of fame
 */

export type SeasonPhase = 'registration' | 'tactics' | 'rounds';

/** Registration closes after the 20th (hard deadline, vision 1.3). */
export const REG_CLOSE_DAY = 20;
/** Tactics deadline: end of day 24 (vision 1.3). */
export const TACTICS_DEADLINE_DAY = 24;
/** First round of the grid is simulated on day 25. */
export const FIRST_ROUND_DAY = 25;

export function seasonNumberOf(date: Date): number {
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

/** First month of the season number, as a UTC Date. */
export function seasonStart(season: number): Date {
  const year = Math.floor(season / 12);
  const month = season % 12;
  return new Date(Date.UTC(year, month, 1));
}

export function dayOfMonthUtc(date: Date): number {
  return date.getUTCDate();
}

/** Last calendar day of the season's month (28..31). */
export function lastDayOfSeason(season: number): number {
  const start = seasonStart(season);
  return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
}

export function dayStartUtc(season: number, day: number): Date {
  const start = seasonStart(season);
  return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), day));
}

export function phaseAt(date: Date): SeasonPhase {
  const day = dayOfMonthUtc(date);
  if (day <= REG_CLOSE_DAY) return 'registration';
  if (day < FIRST_ROUND_DAY) return 'tactics';
  return 'rounds';
}

/**
 * The round that must be simulated on this date, or null when nothing is due
 * yet. Round r is due on day 24+r; past the last day of the month every
 * remaining round is due (catch-up so the season always finishes).
 */
export function dueRoundOnDate(
  date: Date,
  season: number,
  roundsDone: number,
  totalRounds: number,
): number | null {
  if (roundsDone >= totalRounds) return null;
  const day = dayOfMonthUtc(date);
  if (day < FIRST_ROUND_DAY) return null;
  const last = lastDayOfSeason(season);
  const scheduledDay = FIRST_ROUND_DAY + roundsDone;
  if (day >= last) return roundsDone + 1; // catch-up: no more days left
  return day >= scheduledDay ? roundsDone + 1 : null;
}
