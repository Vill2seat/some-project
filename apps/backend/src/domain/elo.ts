/**
 * Elo/MMR mechanics (docs/balance.md 4.7). Pure functions.
 *   E = 1 / (1 + 10^((Rb - Ra)/400))
 *   R' = R + K × (S - E), K = 32 for the first 20 fights then 16,
 *   ×1.25 playoff round win, ×1.5 final.
 * Simulation of fights is stage 2; here only the rating mechanics.
 */

export const ELO_K_START = 32;
export const ELO_K_NORMAL = 16;
export const ELO_K_GAMES_THRESHOLD = 20;
export const PLAYOFF_ROUND_MULT = 1.25;
export const FINAL_MULT = 1.5;

export function expectedScore(ra: number, rb: number): number {
  return 1 / (1 + Math.pow(10, (rb - ra) / 400));
}

export function eloK(gamesPlayed: number): number {
  return gamesPlayed < ELO_K_GAMES_THRESHOLD ? ELO_K_START : ELO_K_NORMAL;
}

/** score: 1 win / 0.5 draw / 0 loss (for the player whose perspective is used). */
export function eloDelta(
  playerRating: number,
  opponentRating: number,
  score: number,
  gamesPlayed: number,
  multiplier = 1,
): number {
  const k = eloK(gamesPlayed) * multiplier;
  return Math.round(k * (score - expectedScore(playerRating, opponentRating)));
}
