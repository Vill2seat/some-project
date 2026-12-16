import type { Repo } from './repo.js';
import { eloDelta } from '../domain/elo.js';

/**
 * Elo/MMR update mechanics (docs/balance.md 4.7). Fight simulation is stage 2;
 * this service is the single place that mutates ratings and appends history.
 * K = 32 for the first 20 recorded fights, then 16; playoff/final multipliers
 * are passed by the caller (scheduler).
 */

export interface EloUpdate {
  fightId: number;
  fighterA: number;
  fighterB: number;
  /** Result from A's perspective: 1 win, 0.5 draw, 0 loss. */
  scoreA: number;
  multiplier?: number;
}

export interface EloUpdateResult {
  playerA: { before: number; after: number; delta: number };
  playerB: { before: number; after: number; delta: number };
}

export async function updateRatings(repo: Repo, input: EloUpdate): Promise<EloUpdateResult> {
  if (![0, 0.5, 1].includes(input.scoreA)) {
    throw new Error('scoreA must be 0, 0.5 or 1');
  }
  return repo.transaction(async (tx) => {
    const playerA = await tx.findPlayerById(input.fighterA);
    const playerB = await tx.findPlayerById(input.fighterB);
    if (!playerA || !playerB) throw new Error('Unknown fighter');
    const gamesA = await tx.countEloEntries(playerA.id);
    const gamesB = await tx.countEloEntries(playerB.id);
    const deltaA = eloDelta(playerA.mmr, playerB.mmr, input.scoreA, gamesA, input.multiplier ?? 1);
    const deltaB = eloDelta(playerB.mmr, playerA.mmr, 1 - input.scoreA, gamesB, input.multiplier ?? 1);
    const afterA = playerA.mmr + deltaA;
    const afterB = playerB.mmr + deltaB;
    await tx.updateMmr(playerA.id, afterA);
    await tx.updateMmr(playerB.id, afterB);
    await tx.insertEloHistory({
      player_id: playerA.id,
      fight_id: input.fightId,
      delta: deltaA,
      mmr_before: playerA.mmr,
      mmr_after: afterA,
    });
    await tx.insertEloHistory({
      player_id: playerB.id,
      fight_id: input.fightId,
      delta: deltaB,
      mmr_before: playerB.mmr,
      mmr_after: afterB,
    });
    return {
      playerA: { before: playerA.mmr, after: afterA, delta: deltaA },
      playerB: { before: playerB.mmr, after: afterB, delta: deltaB },
    };
  });
}
