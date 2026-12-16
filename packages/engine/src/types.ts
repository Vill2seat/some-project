/**
 * Public types of the Fight Engine.
 *
 * The engine is a pure function: same inputs + same seed => same output.
 * It must never touch the DB, the network, the clock or Math.random().
 */

/** All fighter characteristics, scale 1..100 (docs/balance.md 4.1). */
export interface StatBlock {
  punch_power: number;
  punch_acc: number;
  kicks: number;
  clinch: number;
  td: number;
  td_def: number;
  sub: number;
  sub_def: number;
  wrestling: number;
  gnp: number;
  endurance: number;
  speed: number;
  chin: number;
}

export const STAT_KEYS: readonly (keyof StatBlock)[] = [
  'punch_power',
  'punch_acc',
  'kicks',
  'clinch',
  'td',
  'td_def',
  'sub',
  'sub_def',
  'wrestling',
  'gnp',
  'endurance',
  'speed',
  'chin',
] as const;

/** Body traits chosen at creation (docs/balance.md 4.1). Up to 2 per fighter. */
export type TraitId =
  | 'long_arms'
  | 'iron_chin'
  | 'heavy_hand'
  | 'engine'
  | 'fast_legs'
  | 'wrestling_base'
  | 'flexibility'
  | 'composure';

export type FightStyle = 'striker' | 'wrestler' | 'balanced';

/** Fighter snapshot handed to simulate(); server-side only, never serialized to clients. */
export interface FighterInput {
  name: string;
  stats: StatBlock;
  traits: TraitId[];
  style: FightStyle;
  /** 0..100; fight multiplier 0.9 + 0.2 * form / 100 (docs/balance.md 4.2). */
  form: number;
}

/** Tactics config chosen by the player (docs/balance.md 4.8). */
export interface Tactics {
  td_frequency: number;
  clinch_frequency: number;
  pressure: number;
  sub_hunt: number;
  defensive: number;
  round_plan?: {
    late_fight?: {
      pressure_delta?: number;
    };
  };
}

export const DEFAULT_TACTICS: Tactics = {
  td_frequency: 0.15,
  clinch_frequency: 0.1,
  pressure: 0.4,
  sub_hunt: 0.1,
  defensive: 0.2,
};

export type Position = 'STANDUP' | 'CLINCH' | 'GROUND';

export type Actor = 'A' | 'B';

/**
 * Single event of the fight log — the contract consumed by the client
 * (replay/broadcast). Changing the shape requires a new engine_version.
 */
export interface FightEvent {
  /** Tick index since the start of the fight, 1-based. */
  tick: number;
  /** Round number, 1-based. */
  round: number;
  /** Broadcast timestamp of the tick, ms from the start of the fight. */
  timestamp_ms: number;
  actor: Actor;
  action: string;
  result: string;
  damage: number;
  position: Position;
  /**
   * Cumulative public fight state at the moment of the event (0..100):
   * remaining hp/stamina of both fighters AFTER this event. Public fight
   * numbers (not body stats); optional so older logs stay valid.
   */
  hp_a?: number;
  hp_b?: number;
  st_a?: number;
  st_b?: number;
}

export type WinMethod = 'KO' | 'TKO' | 'SUB' | 'DEC';
export type Winner = 'A' | 'B' | 'DRAW';
export type DecidedBy = 'finish' | 'scorecards' | 'damage_tiebreak' | 'coin_flip';

/** Public fight outcome — safe to persist into fights.result JSONB. */
export interface FightResult {
  winner: Winner;
  method: WinMethod;
  decided_by: DecidedBy;
  round: number;
  tick: number;
  timestamp_ms: number;
  /** Total judge scorecards (10-9/10-8/10-10 per round, docs/balance.md 4.5). */
  score_a: number;
  score_b: number;
  /** Total damage dealt by each fighter (public fight statistic). */
  damage_a: number;
  damage_b: number;
  /** Remaining hp/stamina at the end of the fight. */
  hp_a: number;
  hp_b: number;
  stamina_a: number;
  stamina_b: number;
}

/** Public per-fighter fight statistics (docs: fights.result JSONB {stats}). */
export interface FighterFightStats {
  strikes_landed: number;
  strikes_thrown: number;
  heavy_landed: number;
  tds_landed: number;
  tds_defended: number;
  sub_attempts: number;
  control_ticks: number;
}

export interface FightLog {
  engine_version: number;
  seed: number;
  result: FightResult;
  events: FightEvent[];
  stats: { A: FighterFightStats; B: FighterFightStats };
}
