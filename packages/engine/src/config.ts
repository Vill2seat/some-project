import type { TraitId } from './types.js';

/**
 * Engine calibration config. All fight-relevant constants from
 * docs/balance.md 4.6 live here, mirroring the JSONB `engine_versions.config`
 * table — never hardcoded in formulas. A new constant value = a new
 * engine_version, old fights are never re-simulated.
 */
export interface EngineConfig {
  engine_version: number;
  /** Non-title fights: 3 rounds; title fights: 5. */
  rounds: number;
  ticks_per_round: number;
  /** Broadcast pacing: real time of one tick, ms (60 ticks ~ 5 min round). */
  tick_ms: number;

  /* --- calibration constants, docs/balance.md 4.6 --- */
  /** Current 0.75; calibration target 0.45 (30-35% of fights finished early). */
  ko_calibration: number;
  td_base_standup: number;
  td_base_clinch: number;
  sub_base: number;
  heavy_ratio_base: number;
  heavy_ratio_pressure: number;
  /** INITIATIVE_SPD: speed influence on initiative = spd/400. */
  initiative_speed_divisor: number;

  /* --- derived damage model, docs/balance.md 4.4 --- */
  damage: {
    base: number;
    power_divisor: number;
    variance_min: number;
    variance_max: number;
    coef_jab: number;
    coef_heavy: number;
    coef_knee: number;
    coef_gnp_min: number;
    coef_gnp_max: number;
    coef_bottom_strikes: number;
  };
  ko: {
    damage_divisor: number;
    chin_base: number;
    chin_divisor: number;
  };
  tko: {
    hp_threshold: number;
    chance: number;
  };
  prob: {
    land_base: number;
    land_acc_divisor: number;
    land_min: number;
    land_max: number;
    defensive_mult_per_point: number;
    td_min: number;
    td_max: number;
    td_def_boost_per_point: number;
    /** Opponent td_def weight in the TD ratio: A/(A + td_def_factor*B*boost). */
    td_def_factor: number;
    td_defense_points: number;
    sub_min: number;
    sub_max: number;
    sub_round_bonus: number;
    sub_bottom_base: number;
    sub_fail_dominance_penalty: number;
    sub_fail_standup_chance: number;
    getup_base: number;
    getup_top_factor: number;
    getup_min: number;
    getup_max: number;
    clinch_entry_max: number;
  };
  /** eff(X) = X * (base + stamina_coef * stamina/100) * form_factor. */
  eff: {
    base: number;
    stamina_coef: number;
  };
  regen: {
    base: number;
    endurance_coef: number;
    ground_bottom_mult: number;
    clinch_mult: number;
  };
  judging: {
    damage_mult: number;
    td_standup_points: number;
    td_clinch_points: number;
    control_tick_points: number;
    sub_attempt_points: number;
    ten_eight_ratio: number;
    /** |points diff| below this counts as an even 10-10 round. */
    round_tie_eps: number;
  };
  behavior: {
    desperation_hp_threshold: number;
    desperation_mult: number;
    late_round_mult: number;
    stamina_filter_share: number;
    stamina_filter_mult: number;
    /** Extra stamina cost multiplier in rounds >= 3; composure halves it. */
    late_round_stamina_penalty: number;
    dominance_start: number;
    dominance_pass_gain: number;
    dominance_tick_drift: number;
    dominance_min: number;
  };
  stamina_costs: {
    jab: number;
    heavy_strike: number;
    td_attempt: number;
    clinch_entry: number;
    knee: number;
    td_from_clinch: number;
    break_clinch: number;
    sub_attempt: number;
    gnp: number;
    pass: number;
    sub_bottom: number;
    getup: number;
    strikes_bottom: number;
  };
}

/**
 * Default config = engine_versions row v1 (docs/balance.md 4.6 "Текущее").
 *
 * TODO(balance): ko_calibration 0.75 is the prototype value; docs target 0.45
 * to bring early finishes to 30-35%. Not silently retuned here — see report.
 */
export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  engine_version: 1,
  rounds: 3,
  ticks_per_round: 60,
  tick_ms: 5000,

  ko_calibration: 0.75,
  td_base_standup: 0.3,
  td_base_clinch: 0.45,
  sub_base: 0.06,
  heavy_ratio_base: 0.3,
  heavy_ratio_pressure: 0.4,
  initiative_speed_divisor: 400,

  damage: {
    base: 2.2,
    power_divisor: 18,
    variance_min: 0.7,
    variance_max: 1.3,
    coef_jab: 0.4,
    coef_heavy: 1.0,
    coef_knee: 0.55,
    coef_gnp_min: 0.45,
    coef_gnp_max: 0.9,
    coef_bottom_strikes: 0.2,
  },
  ko: {
    damage_divisor: 60,
    chin_base: 50,
    chin_divisor: 100,
  },
  tko: {
    hp_threshold: 12,
    chance: 0.3,
  },
  prob: {
    land_base: 0.25,
    land_acc_divisor: 150,
    land_min: 0.15,
    land_max: 0.75,
    defensive_mult_per_point: 0.1,
    td_min: 0.05,
    td_max: 0.75,
    td_def_boost_per_point: 0.15,
    td_def_factor: 0.9,
    td_defense_points: 0.3,
    sub_min: 0.005,
    sub_max: 0.35,
    sub_round_bonus: 0.15,
    sub_bottom_base: 0.03,
    sub_fail_dominance_penalty: 0.15,
    sub_fail_standup_chance: 0.35,
    getup_base: 0.12,
    getup_top_factor: 0.7,
    getup_min: 0.02,
    getup_max: 0.4,
    clinch_entry_max: 0.7,
  },
  eff: {
    base: 0.4,
    stamina_coef: 0.6,
  },
  regen: {
    base: 0.3,
    endurance_coef: 0.6,
    ground_bottom_mult: 0.5,
    clinch_mult: 0.7,
  },
  judging: {
    damage_mult: 0.5,
    td_standup_points: 2.0,
    td_clinch_points: 1.5,
    control_tick_points: 0.05,
    sub_attempt_points: 1.2,
    ten_eight_ratio: 2.0,
    round_tie_eps: 0.5,
  },
  behavior: {
    desperation_hp_threshold: 25,
    desperation_mult: 1.4,
    late_round_mult: 1.3,
    stamina_filter_share: 0.25,
    stamina_filter_mult: 0.3,
    late_round_stamina_penalty: 1.15,
    dominance_start: 0.5,
    dominance_pass_gain: 0.1,
    dominance_tick_drift: 0.02,
    dominance_min: 0.2,
  },
  stamina_costs: {
    jab: 1,
    heavy_strike: 5,
    td_attempt: 6,
    clinch_entry: 3,
    knee: 3,
    td_from_clinch: 4,
    break_clinch: 1,
    sub_attempt: 4,
    gnp: 2.5,
    pass: 2,
    sub_bottom: 4,
    getup: 5,
    strikes_bottom: 2,
  },
};

/** Freeze so a rogue consumer cannot mutate shared defaults. */
Object.freeze(DEFAULT_ENGINE_CONFIG);

/** Per-trait fight modifiers (docs/balance.md 4.1). */
export interface TraitModifiers {
  /** Multiplier on standing strike damage. */
  strikeDamageMult: number;
  /** Multiplier on heavy strike landing chance. */
  heavyAccMult: number;
  /** Multiplier on heavy strike damage (KO-relevant). */
  heavyDamageMult: number;
  /** Multiplier on damage taken from heavy strikes. */
  heavyDamageTakenMult: number;
  /** Flat bonus to chin in KO probability. */
  chinBonus: number;
  /** Flat penalty to speed. */
  speedPenalty: number;
  /** Multiplier on stamina regen. */
  regenMult: number;
  /** Additive initiative bonus. */
  initiativeBonus: number;
  /** Multiplier applied to the opponent's landing chance (evasion). */
  opponentLandMult: number;
  /** Multiplier on clinch entry / clinch TD success (control in the clinch). */
  clinchControlMult: number;
  /** Multiplier on get-up chance from the bottom. */
  getupMult: number;
  /** Extra stamina cost multiplier for heavy actions. */
  heavyStaminaMult: number;
}

const TRAIT_TABLE: Record<TraitId, Partial<TraitModifiers>> = {
  long_arms: { strikeDamageMult: 1.08, clinchControlMult: 0.9 },
  iron_chin: { chinBonus: 15, speedPenalty: 3 },
  heavy_hand: { heavyDamageMult: 1.2, heavyAccMult: 0.95 },
  engine: { regenMult: 1.15, heavyDamageTakenMult: 0.95 },
  fast_legs: { initiativeBonus: 0.1, opponentLandMult: 0.95, heavyStaminaMult: 1.1 },
  wrestling_base: {},
  flexibility: { getupMult: 1.2 },
  composure: {},
};

/** wrestling_base: flat stat shifts applied before the fight (docs 4.1). */
export const TRAIT_STAT_SHIFTS: Partial<Record<TraitId, Partial<Record<string, number>>>> = {
  wrestling_base: { td: 8, gnp: 5, sub: -5 },
};

/** Keys accumulated additively instead of multiplicatively. */
const FLAT_TRAIT_KEYS = new Set<keyof TraitModifiers>(['chinBonus', 'speedPenalty']);

export function traitModifiers(traits: readonly TraitId[]): TraitModifiers {
  const acc: TraitModifiers = {
    strikeDamageMult: 1,
    heavyAccMult: 1,
    heavyDamageMult: 1,
    heavyDamageTakenMult: 1,
    chinBonus: 0,
    speedPenalty: 0,
    regenMult: 1,
    initiativeBonus: 0,
    opponentLandMult: 1,
    clinchControlMult: 1,
    getupMult: 1,
    heavyStaminaMult: 1,
  };
  for (const t of traits) {
    const m = TRAIT_TABLE[t];
    if (!m) continue;
    for (const [k, v] of Object.entries(m) as [keyof TraitModifiers, number][]) {
      acc[k] = FLAT_TRAIT_KEYS.has(k) ? acc[k] + v : acc[k] * v;
    }
  }
  return acc;
}
