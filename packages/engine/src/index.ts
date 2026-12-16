export {
  simulate,
} from './simulate.js';
export {
  DEFAULT_ENGINE_CONFIG,
  TRAIT_STAT_SHIFTS,
  traitModifiers,
  type EngineConfig,
  type TraitModifiers,
} from './config.js';
export { mulberry32, clamp, weightedRandom, type Rng } from './rng.js';
export {
  EQUAL_A,
  EQUAL_B,
  STRIKER,
  WRESTLER,
  FAVORITE,
  UNDERDOG,
  TACTICS_TD_PRESSURE,
  TACTICS_SPRAWL,
  aggregate,
  fmtPct,
  type BatchOutcome,
} from './scenarios.js';
export {
  DEFAULT_TACTICS,
  STAT_KEYS,
  type Actor,
  type FightEvent,
  type FighterFightStats,
  type FighterInput,
  type FightLog,
  type FightResult,
  type FightStyle,
  type Position,
  type StatBlock,
  type Tactics,
  type TraitId,
  type WinMethod,
  type Winner,
} from './types.js';
