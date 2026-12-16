import type { FighterInput, StatBlock, Tactics } from './types.js';
import { DEFAULT_TACTICS } from './types.js';

/**
 * Reference scenario fixtures shared by the balance tests and the CLI
 * simulator. Stat blocks describe "career-mid" tournament fighters (novices
 * start at 20-35 and grow before their first tournaments); they are
 * server-side test data and never leave the backend.
 */

function stats(overrides: Partial<StatBlock>): StatBlock {
  return {
    punch_power: 25,
    punch_acc: 25,
    kicks: 25,
    clinch: 25,
    td: 25,
    td_def: 25,
    sub: 20,
    sub_def: 20,
    wrestling: 25,
    gnp: 20,
    endurance: 25,
    speed: 25,
    chin: 25,
    ...overrides,
  };
}

function fighter(
  name: string,
  style: FighterInput['style'],
  overrides: Partial<StatBlock>,
): FighterInput {
  return { name, style, traits: [], form: 100, stats: stats(overrides) };
}

/** Two identical mid-level fighters: sanity check for the 50% corridor. */
export const EQUAL_A: FighterInput = fighter('Equal A', 'balanced', {
  punch_power: 45,
  punch_acc: 45,
  kicks: 45,
  clinch: 45,
  td: 45,
  td_def: 45,
  sub: 40,
  sub_def: 40,
  wrestling: 45,
  gnp: 40,
  endurance: 50,
  speed: 50,
  chin: 50,
});

export const EQUAL_B: FighterInput = { ...EQUAL_A, name: 'Equal B' };

export const STRIKER: FighterInput = fighter('Striker', 'striker', {
  punch_power: 60,
  punch_acc: 58,
  kicks: 55,
  clinch: 40,
  chin: 50,
  endurance: 55,
  speed: 58,
  td: 28,
  td_def: 45,
  wrestling: 28,
  gnp: 22,
  sub: 22,
  sub_def: 40,
});

export const WRESTLER: FighterInput = fighter('Wrestler', 'wrestler', {
  td: 55,
  td_def: 52,
  wrestling: 55,
  gnp: 50,
  sub: 45,
  sub_def: 45,
  clinch: 45,
  punch_power: 32,
  punch_acc: 30,
  kicks: 25,
  speed: 42,
  endurance: 55,
  chin: 52,
});

/** Total favorite (85-90) and a raw novice (20-35). */
export const FAVORITE: FighterInput = fighter('Favorite', 'balanced', {
  punch_power: 90,
  punch_acc: 90,
  kicks: 85,
  clinch: 85,
  td: 85,
  td_def: 90,
  sub: 85,
  sub_def: 90,
  wrestling: 90,
  gnp: 85,
  endurance: 90,
  speed: 90,
  chin: 90,
});

export const UNDERDOG: FighterInput = fighter('Underdog', 'balanced', {
  punch_power: 20,
  punch_acc: 20,
  kicks: 20,
  clinch: 20,
  td: 20,
  td_def: 20,
  sub: 20,
  sub_def: 20,
  wrestling: 20,
  gnp: 20,
  endurance: 20,
  speed: 20,
  chin: 20,
});

/** Wrestler game plan: pressure with takedowns, hunt submissions (docs 4.6). */
export const TACTICS_TD_PRESSURE: Tactics = {
  ...DEFAULT_TACTICS,
  td_frequency: 0.45,
  sub_hunt: 0.3,
};

/** Striker sprawl answer: almost no takedowns, high defensive. */
export const TACTICS_SPRAWL: Tactics = {
  ...DEFAULT_TACTICS,
  td_frequency: 0.05,
  defensive: 0.8,
};

export interface BatchOutcome {
  fights: number;
  winA: number;
  winB: number;
  draw: number;
  ko: number;
  tko: number;
  sub: number;
  dec: number;
  /** Share of fights finished before the judges (KO+TKO+SUB). */
  finishShare: number;
  avgRounds: number;
}

/** Aggregate a batch of fights into winrate / method shares. */
export function aggregate(
  fights: number,
  outcomes: { winner: string; method: string; round: number }[],
): BatchOutcome {
  const acc: BatchOutcome = {
    fights,
    winA: 0,
    winB: 0,
    draw: 0,
    ko: 0,
    tko: 0,
    sub: 0,
    dec: 0,
    finishShare: 0,
    avgRounds: 0,
  };
  for (const r of outcomes) {
    if (r.winner === 'A') acc.winA++;
    else if (r.winner === 'B') acc.winB++;
    else acc.draw++;
    if (r.method === 'KO') acc.ko++;
    else if (r.method === 'TKO') acc.tko++;
    else if (r.method === 'SUB') acc.sub++;
    else acc.dec++;
    acc.avgRounds += r.round;
  }
  const n = Math.max(1, fights);
  acc.winA /= n;
  acc.winB /= n;
  acc.draw /= n;
  acc.ko /= n;
  acc.tko /= n;
  acc.sub /= n;
  acc.dec /= n;
  acc.finishShare = acc.ko + acc.tko + acc.sub;
  acc.avgRounds /= n;
  return acc;
}

export function fmtPct(x: number): string {
  return (100 * x).toFixed(1) + '%';
}
