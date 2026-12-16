import {
  DEFAULT_ENGINE_CONFIG,
  traitModifiers,
  TRAIT_STAT_SHIFTS,
  type EngineConfig,
  type TraitModifiers,
} from './config.js';
import { clamp, mulberry32, weightedRandom, type Rng } from './rng.js';
import {
  DEFAULT_TACTICS,
  STAT_KEYS,
  type TraitId,
  type Actor,
  type FightEvent,
  type FighterFightStats,
  type FighterInput,
  type FightLog,
  type FightResult,
  type Position,
  type StatBlock,
  type Tactics,
} from './types.js';

const actorLabel = (i: 0 | 1): Actor => (i === 0 ? 'A' : 'B');

interface Side {
  name: string;
  traits: TraitId[];
  stats: StatBlock;
  mods: TraitModifiers;
  style: FighterInput['style'];
  formFactor: number;
  hp: number;
  stamina: number;
  trauma: number;
  roundPts: number;
  totalDamage: number;
  fightStats: FighterFightStats;
}

function emptyFightStats(): FighterFightStats {
  return {
    strikes_landed: 0,
    strikes_thrown: 0,
    heavy_landed: 0,
    tds_landed: 0,
    tds_defended: 0,
    sub_attempts: 0,
    control_ticks: 0,
  };
}

/** Apply trait stat shifts and clamp to the 1..100 scale. */
function adjustedStats(input: FighterInput): StatBlock {
  const out = {} as StatBlock;
  for (const key of STAT_KEYS) {
    let v = input.stats[key] ?? 0;
    for (const trait of input.traits) {
      const shift = TRAIT_STAT_SHIFTS[trait]?.[key];
      if (shift !== undefined) v += shift;
    }
    out[key] = clamp(v, 1, 100);
  }
  return out;
}

function makeSide(input: FighterInput): Side {
  return {
    name: input.name,
    traits: [...input.traits],
    stats: adjustedStats(input),
    mods: traitModifiers(input.traits),
    style: input.style,
    formFactor: 0.9 + (0.2 * clamp(input.form, 0, 100)) / 100,
    hp: 100,
    stamina: 100,
    trauma: 0,
    roundPts: 0,
    totalDamage: 0,
    fightStats: emptyFightStats(),
  };
}

function effectiveStat(side: Side, key: keyof StatBlock): number {
  const staminaFactor =
    0.4 + 0.6 * (side.stamina / 100);
  return side.stats[key] * staminaFactor * side.formFactor;
}

/**
 * Simulate a fight.
 *
 * Pure deterministic function: (fighterA, fighterB, tacticsA, tacticsB, seed,
 * config) -> full event log + result. One RNG instance, fixed call order.
 * Same inputs always produce a bit-identical log.
 */
export function simulate(
  fighterA: FighterInput,
  fighterB: FighterInput,
  tacticsA: Tactics = DEFAULT_TACTICS,
  tacticsB: Tactics = DEFAULT_TACTICS,
  seed: number,
  config: EngineConfig = DEFAULT_ENGINE_CONFIG,
): FightLog {
  const rng = mulberry32(seed);
  const sides: [Side, Side] = [makeSide(fighterA), makeSide(fighterB)];
  const tactics: [Tactics, Tactics] = [tacticsA, tacticsB];

  const events: FightEvent[] = [];
  // Position is read/written through helpers: closures below reassign it, and
  // TS flow narrowing cannot track those assignments across loop iterations.
  let positionState: Position = 'STANDUP';
  const getPosition = (): Position => positionState;
  const setPosition = (p: Position): void => {
    positionState = p;
  };
  /** Index of the fighter on top in GROUND, -1 when not on the ground. */
  let top = -1;
  let dominance = config.behavior.dominance_start;

  let scoreA = 0;
  let scoreB = 0;
  let finish: { winner: 0 | 1; method: 'KO' | 'TKO' | 'SUB'; round: number; tick: number } | null =
    null;

  const pushEvent = (
    tick: number,
    round: number,
    actor: Actor,
    action: string,
    result: string,
    damage: number,
  ): void => {
    events.push({
      tick,
      round,
      timestamp_ms: tick * config.tick_ms,
      actor,
      action,
      result,
      damage,
      position: getPosition(),
      // Cumulative public state after this event (broadcast replay shows
      // hp/stamina bars; these are fight numbers, not body stats).
      hp_a: round2(sides[0].hp),
      hp_b: round2(sides[1].hp),
      st_a: round2(sides[0].stamina),
      st_b: round2(sides[1].stamina),
    });
  };

  const staminaCost = (base: number, actor: Side, round: number, heavy: boolean): number => {
    let cost = base;
    if (heavy) cost *= actor.mods.heavyStaminaMult;
    if (round >= 3) {
      const penalty = config.behavior.late_round_stamina_penalty;
      // composure trait: half of the late-round penalty.
      cost *= actor.traits.includes('composure') ? 1 - (penalty - 1) / 2 : penalty;
    }
    return cost;
  };

  const spendStamina = (side: Side, amount: number): void => {
    side.stamina = clamp(side.stamina - amount, 0, 100);
  };

  /** Apply damage, accumulate judge points and public fight stats. */
  const applyDamage = (
    tick: number,
    round: number,
    attackerIdx: 0 | 1,
    defenderIdx: 0 | 1,
    action: string,
    rawDamage: number,
  ): number => {
    const attacker = sides[attackerIdx];
    const defender = sides[defenderIdx];
    const dmg = Math.max(0, rawDamage);
    defender.hp = clamp(defender.hp - dmg, 0, 100);
    attacker.roundPts += dmg * config.judging.damage_mult;
    attacker.totalDamage += dmg;
    attacker.fightStats.strikes_thrown += 1;
    attacker.fightStats.strikes_landed += 1;
    pushEvent(tick, round, actorLabel(attackerIdx), action, 'landed', round2(dmg));
    return dmg;
  };

  const missEvent = (
    tick: number,
    round: number,
    attackerIdx: 0 | 1,
    action: string,
  ): void => {
    sides[attackerIdx].fightStats.strikes_thrown += 1;
    pushEvent(tick, round, actorLabel(attackerIdx), action, 'missed', 0);
  };

  const round2 = (x: number): number => Math.round(x * 100) / 100;

  outer: for (let round = 1; round <= config.rounds; round++) {
    sides[0].roundPts = 0;
    sides[1].roundPts = 0;

    for (let t = 1; t <= config.ticks_per_round; t++) {
      const tick = (round - 1) * config.ticks_per_round + t;
      // narrowing cannot see those assignments across loop iterations.
      // Stamina regeneration (docs/balance.md 4.3).
      for (let i = 0; i < 2; i++) {
        const side = sides[i as 0 | 1];
        let regen =
          config.regen.base + config.regen.endurance_coef * (effectiveStat(side, 'endurance') / 100);
        regen *= side.mods.regenMult;
        if (getPosition() === 'CLINCH') regen *= config.regen.clinch_mult;
        if (getPosition() === 'GROUND' && top !== i) regen *= config.regen.ground_bottom_mult;
        side.stamina = clamp(side.stamina + regen, 0, 100);
      }

      // Ground control: top fighter accrues judge points and dominance.
      if (getPosition() === 'GROUND' && top >= 0) {
        const topSide = sides[top as 0 | 1];
        topSide.roundPts += config.judging.control_tick_points;
        topSide.fightStats.control_ticks += 1;
        dominance = clamp(
          dominance + config.behavior.dominance_tick_drift,
          0,
          1,
        );
      }

      // Initiative (docs 4.8): speed decides who acts, clamped away from 0/1.
      const pA = clamp(
        0.5 +
          (effectiveStat(sides[0], 'speed') - effectiveStat(sides[1], 'speed')) /
            config.initiative_speed_divisor +
          sides[0].mods.initiativeBonus -
          sides[1].mods.initiativeBonus,
        0.2,
        0.8,
      );
      const actorIdx: 0 | 1 = rng() < pA ? 0 : 1;
      const oppIdx: 0 | 1 = actorIdx === 0 ? 1 : 0;
      const actor = sides[actorIdx];
      const opponent = sides[oppIdx];
      const tactic = tactics[actorIdx];
      const oppTactic = tactics[oppIdx];

      const desperation =
        actor.hp < config.behavior.desperation_hp_threshold
          ? config.behavior.desperation_mult
          : 1.0;
      const sf = actor.stamina / 100;
      const lateRound =
        round >= 3 && actor.roundPts < opponent.roundPts
          ? config.behavior.late_round_mult
          : 1.0;

      // Blended striking: punches carry most of it, kicks the rest — keeps the
      // kicks stat meaningful without extra actions in the decision tree.
      const strikePower = 0.7 * actor.stats.punch_power + 0.3 * actor.stats.kicks;
      // eff() is linear in the stat, so the effective blended accuracy is the
      // blend of the effective stats.
      const effStrikeAcc = 0.7 * effectiveStat(actor, 'punch_acc') + 0.3 * effectiveStat(actor, 'kicks');

      const landChance = (effAcc: number): number =>
        clamp(
          config.prob.land_base + (effAcc - 50) / config.prob.land_acc_divisor,
          config.prob.land_min,
          config.prob.land_max,
        ) *
        (1 - config.prob.defensive_mult_per_point * oppTactic.defensive) *
        opponent.mods.opponentLandMult;

      const heavyDamage = (): number => {
        let dmg =
          (config.damage.base + strikePower / config.damage.power_divisor) *
          (config.damage.variance_min + rng() * (config.damage.variance_max - config.damage.variance_min)) *
          (0.4 + 0.6 * (actor.stamina / 100));
        dmg *= actor.mods.strikeDamageMult * actor.mods.heavyDamageMult;
        dmg *= opponent.mods.heavyDamageTakenMult;
        return dmg;
      };

      const tryFinishByDamage = (
        tick: number,
        round: number,
        method: 'KO' | 'TKO',
      ): boolean => {
        if (opponent.hp > 0) return false;
        finish = { winner: actorIdx, method, round, tick };
        pushEvent(tick, round, actorLabel(actorIdx), 'finish', method, 0);
        return true;
      };

      const koCheck = (
        tick: number,
        round: number,
        dmg: number,
      ): boolean => {
        // Head trauma is tracked as fight state; the KO formula itself is the
        // one from docs/balance.md 4.4 (trauma multiplier is not defined there).
        opponent.trauma += dmg * 0.1;
        const chinEff = effectiveStat(opponent, 'chin') + opponent.mods.chinBonus;
        const pKo =
          (dmg / config.ko.damage_divisor) *
          (config.ko.chin_divisor / (config.ko.chin_base + chinEff)) *
          config.ko_calibration;
        if (rng() < pKo) {
          finish = { winner: actorIdx, method: 'KO', round, tick };
          pushEvent(tick, round, actorLabel(actorIdx), 'finish', 'KO', 0);
          return true;
        }
        if (opponent.hp < config.tko.hp_threshold && rng() < config.tko.chance) {
          finish = { winner: actorIdx, method: 'TKO', round, tick };
          pushEvent(tick, round, actorLabel(actorIdx), 'finish', 'TKO', 0);
          return true;
        }
        return false;
      };

      const tryTakedown = (tick: number, round: number, base: number, fromClinch: boolean): void => {
        const defBoost = 1 + config.prob.td_def_boost_per_point * oppTactic.defensive;
        const effTd = effectiveStat(actor, 'td');
        const effDef = effectiveStat(opponent, 'td_def');
        const p = clamp(
          (base * effTd) / (effTd + config.prob.td_def_factor * effDef * defBoost),
          config.prob.td_min,
          config.prob.td_max,
        );
        if (rng() < p) {
          setPosition('GROUND');
          top = actorIdx;
          dominance = config.behavior.dominance_start;
          actor.roundPts += fromClinch
            ? config.judging.td_clinch_points
            : config.judging.td_standup_points;
          actor.fightStats.tds_landed += 1;
          pushEvent(tick, round, actorLabel(actorIdx), 'td_attempt', 'td', 0);
        } else {
          opponent.roundPts += config.prob.td_defense_points;
          opponent.fightStats.tds_defended += 1;
          pushEvent(tick, round, actorLabel(actorIdx), 'td_attempt', 'td_defended', 0);
        }
      };

      if (getPosition() === 'STANDUP') {
        const pressure = clamp(
          tactic.pressure +
            (tactic.round_plan?.late_fight?.pressure_delta && round >= 3
              ? tactic.round_plan.late_fight.pressure_delta
              : 0),
          0,
          1,
        );
        const heavyWeight =
          (config.heavy_ratio_base + config.heavy_ratio_pressure * pressure) *
          desperation *
          lateRound *
          (sf > 0.5 ? 1 : 0.4);
        const weights = {
          HEAVY_STRIKE: heavyWeight,
          JAB: 0.5 * (1 - 0.5 * pressure),
          TD_ATTEMPT: tactic.td_frequency * (sf > 0.4 ? 1 : 0.3),
          CLINCH_ENTRY: tactic.clinch_frequency * 0.8,
        };
        // Counter-punching: less heavy damage vs a striker when playing defensive.
        if (opponent.style === 'striker' && tactic.defensive > 0.5) {
          weights.HEAVY_STRIKE *= 0.7;
        }
        // Stamina filter: expensive actions get discounted weight.
        if (config.stamina_costs.heavy_strike * actor.mods.heavyStaminaMult > config.behavior.stamina_filter_share * actor.stamina) {
          weights.HEAVY_STRIKE *= config.behavior.stamina_filter_mult;
        }
        if (config.stamina_costs.td_attempt > config.behavior.stamina_filter_share * actor.stamina) {
          weights.TD_ATTEMPT *= config.behavior.stamina_filter_mult;
        }

        const action = weightedRandom(weights, rng);
        if (action === 'HEAVY_STRIKE') {
          spendStamina(actor, staminaCost(config.stamina_costs.heavy_strike, actor, round, true));
          const p = landChance(effStrikeAcc) * actor.mods.heavyAccMult;
          if (rng() < p) {
            const dmg = heavyDamage();
            applyDamage(tick, round, actorIdx, oppIdx, 'heavy_strike', dmg);
            actor.fightStats.heavy_landed += 1;
            if (tryFinishByDamage(tick, round, 'KO')) break outer;
            if (koCheck(tick, round, dmg)) break outer;
          } else {
            missEvent(tick, round, actorIdx, 'heavy_strike');
          }
        } else if (action === 'JAB') {
          spendStamina(actor, staminaCost(config.stamina_costs.jab, actor, round, false));
          if (rng() < landChance(effStrikeAcc)) {
            const dmg =
              (config.damage.base + strikePower / config.damage.power_divisor) *
              (config.damage.variance_min + rng() * (config.damage.variance_max - config.damage.variance_min)) *
              (0.4 + 0.6 * (actor.stamina / 100)) *
              config.damage.coef_jab *
              actor.mods.strikeDamageMult;
            applyDamage(tick, round, actorIdx, oppIdx, 'jab', dmg);
            if (tryFinishByDamage(tick, round, 'TKO')) break outer;
          } else {
            missEvent(tick, round, actorIdx, 'jab');
          }
        } else if (action === 'TD_ATTEMPT') {
          spendStamina(actor, staminaCost(config.stamina_costs.td_attempt, actor, round, false));
          tryTakedown(tick, round, config.td_base_standup, false);
        } else {
          // CLINCH_ENTRY: clinch control vs opponent wrestling, ratio formula.
          spendStamina(actor, staminaCost(config.stamina_costs.clinch_entry, actor, round, false));
          const effClinch = effectiveStat(actor, 'clinch') * actor.mods.clinchControlMult;
          const effOppWrestling = effectiveStat(opponent, 'wrestling');
          const p = clamp(
            effClinch / (effClinch + effOppWrestling),
            0.1,
            config.prob.clinch_entry_max,
          );
          if (rng() < p) {
            setPosition('CLINCH');
            pushEvent(tick, round, actorLabel(actorIdx), 'clinch_entry', 'clinch', 0);
          } else {
            pushEvent(tick, round, actorLabel(actorIdx), 'clinch_entry', 'clinch_denied', 0);
          }
        }
      } else if (getPosition() === 'CLINCH') {
        const weights = {
          KNEE: 0.35 * desperation,
          TD_FROM_CLINCH: 0.4 * (1 + 0.3 * tactic.td_frequency),
          BREAK: 0.25 * (1 - tactic.clinch_frequency),
        };
        if (config.stamina_costs.td_from_clinch > config.behavior.stamina_filter_share * actor.stamina) {
          weights.TD_FROM_CLINCH *= config.behavior.stamina_filter_mult;
        }

        const action = weightedRandom(weights, rng);
        if (action === 'KNEE') {
          spendStamina(actor, staminaCost(config.stamina_costs.knee, actor, round, false));
          if (rng() < landChance(effectiveStat(actor, 'clinch') * actor.mods.clinchControlMult)) {
            const dmg =
              (config.damage.base + strikePower / config.damage.power_divisor) *
              (config.damage.variance_min + rng() * (config.damage.variance_max - config.damage.variance_min)) *
              (0.4 + 0.6 * (actor.stamina / 100)) *
              config.damage.coef_knee *
              actor.mods.strikeDamageMult;
            applyDamage(tick, round, actorIdx, oppIdx, 'knee', dmg);
            if (tryFinishByDamage(tick, round, 'TKO')) break outer;
          } else {
            missEvent(tick, round, actorIdx, 'knee');
          }
        } else if (action === 'TD_FROM_CLINCH') {
          spendStamina(actor, staminaCost(config.stamina_costs.td_from_clinch, actor, round, false));
          tryTakedown(tick, round, config.td_base_clinch, true);
        } else {
          spendStamina(actor, staminaCost(config.stamina_costs.break_clinch, actor, round, false));
          setPosition('STANDUP');
          pushEvent(tick, round, actorLabel(actorIdx), 'break', 'standup', 0);
        }
      } else {
        // GROUND
        if (top === actorIdx) {
          const weights = {
            SUB_ATTEMPT:
              (0.1 + 0.25 * tactic.sub_hunt) * dominance * (1 + 0.2 * (round - 1)),
            GNP: 0.55 * desperation * (opponent.hp < 20 ? 1.5 : 1.0),
            PASS: 0.15 + 0.1 * (1 - dominance),
          };
          if (config.stamina_costs.sub_attempt > config.behavior.stamina_filter_share * actor.stamina) {
            weights.SUB_ATTEMPT *= config.behavior.stamina_filter_mult;
          }

          const action = weightedRandom(weights, rng);
          if (action === 'SUB_ATTEMPT') {
            spendStamina(actor, staminaCost(config.stamina_costs.sub_attempt, actor, round, false));
            actor.roundPts += config.judging.sub_attempt_points;
            actor.fightStats.sub_attempts += 1;
            const effSub = effectiveStat(actor, 'sub');
            const effSubDef = effectiveStat(opponent, 'sub_def');
            const p = clamp(
              (config.sub_base * effSub) /
                (effSub + effSubDef) *
                (0.6 + dominance) *
                (1 + config.prob.sub_round_bonus * (round - 1)),
              config.prob.sub_min,
              config.prob.sub_max,
            );
            if (rng() < p) {
              finish = { winner: actorIdx, method: 'SUB', round, tick };
              pushEvent(tick, round, actorLabel(actorIdx), 'sub_attempt', 'sub', 0);
              break outer;
            }
            dominance = clamp(
              dominance - config.prob.sub_fail_dominance_penalty,
              config.behavior.dominance_min,
              1,
            );
            pushEvent(tick, round, actorLabel(actorIdx), 'sub_attempt', 'sub_failed', 0);
            if (rng() < config.prob.sub_fail_standup_chance) {
              setPosition('STANDUP');
              top = -1;
              pushEvent(tick, round, actorLabel(actorIdx), 'sub_attempt', 'standup', 0);
            }
          } else if (action === 'GNP') {
            spendStamina(actor, staminaCost(config.stamina_costs.gnp, actor, round, false));
            if (rng() < landChance(effectiveStat(actor, 'gnp'))) {
              const gnpCoef =
                config.damage.coef_gnp_min +
                (config.damage.coef_gnp_max - config.damage.coef_gnp_min) * dominance;
              const dmg =
                (config.damage.base + actor.stats.gnp / config.damage.power_divisor) *
                (config.damage.variance_min + rng() * (config.damage.variance_max - config.damage.variance_min)) *
                (0.4 + 0.6 * (actor.stamina / 100)) *
                gnpCoef;
              applyDamage(tick, round, actorIdx, oppIdx, 'gnp', dmg);
              if (tryFinishByDamage(tick, round, 'TKO')) break outer;
            } else {
              missEvent(tick, round, actorIdx, 'gnp');
            }
          } else {
            // PASS: improve position.
            spendStamina(actor, staminaCost(config.stamina_costs.pass, actor, round, false));
            dominance = clamp(dominance + config.behavior.dominance_pass_gain, 0, 1);
            pushEvent(tick, round, actorLabel(actorIdx), 'pass', 'dominance_up', 0);
          }
        } else {
          // Bottom game.
          const weights = {
            SUB_BOTTOM: 0.05 + 0.15 * tactic.sub_hunt,
            GETUP: 0.8 * (1 - 0.3 * dominance),
            STRIKES_BOTTOM: 0.1,
          };
          const action = weightedRandom(weights, rng);
          if (action === 'SUB_BOTTOM') {
            spendStamina(actor, staminaCost(config.stamina_costs.sub_bottom, actor, round, false));
            actor.roundPts += config.judging.sub_attempt_points;
            actor.fightStats.sub_attempts += 1;
            const effSub = effectiveStat(actor, 'sub');
            const effSubDef = effectiveStat(opponent, 'sub_def');
            const p = clamp(
              (config.prob.sub_bottom_base * 2 * effSub) / (effSub + effSubDef),
              config.prob.sub_min,
              config.prob.sub_max,
            );
            if (rng() < p) {
              finish = { winner: actorIdx, method: 'SUB', round, tick };
              pushEvent(tick, round, actorLabel(actorIdx), 'sub_bottom', 'sub', 0);
              break outer;
            }
            pushEvent(tick, round, actorLabel(actorIdx), 'sub_bottom', 'sub_failed', 0);
          } else if (action === 'GETUP') {
            spendStamina(actor, staminaCost(config.stamina_costs.getup, actor, round, false));
            const effBottom = effectiveStat(actor, 'wrestling');
            const effTop = effectiveStat(opponent, 'wrestling');
            const p = clamp(
              (config.prob.getup_base * effBottom) /
                (effBottom + config.prob.getup_top_factor * effTop),
              config.prob.getup_min,
              config.prob.getup_max,
            ) * actor.mods.getupMult;
            if (rng() < p) {
              setPosition('STANDUP');
              top = -1;
              dominance = config.behavior.dominance_start;
              pushEvent(tick, round, actorLabel(actorIdx), 'getup', 'standup', 0);
            } else {
              pushEvent(tick, round, actorLabel(actorIdx), 'getup', 'stayed_down', 0);
            }
          } else {
            spendStamina(actor, staminaCost(config.stamina_costs.strikes_bottom, actor, round, false));
            if (rng() < landChance(effStrikeAcc)) {
              const dmg =
                (config.damage.base + strikePower / config.damage.power_divisor) *
                (config.damage.variance_min + rng() * (config.damage.variance_max - config.damage.variance_min)) *
                (0.4 + 0.6 * (actor.stamina / 100)) *
                config.damage.coef_bottom_strikes;
              applyDamage(tick, round, actorIdx, oppIdx, 'strikes_bottom', dmg);
            } else {
              missEvent(tick, round, actorIdx, 'strikes_bottom');
            }
          }
        }
      }
    }

    // Round scoring (docs/balance.md 4.5): 10-9, 10-8 on dominance, rare 10-10.
    const aPts = sides[0].roundPts;
    const bPts = sides[1].roundPts;
    if (Math.abs(aPts - bPts) < config.judging.round_tie_eps) {
      scoreA += 10;
      scoreB += 10;
    } else if (aPts > bPts) {
      scoreA += 10;
      scoreB += aPts > config.judging.ten_eight_ratio * bPts ? 8 : 9;
    } else {
      scoreB += 10;
      scoreA += bPts > config.judging.ten_eight_ratio * aPts ? 8 : 9;
    }
  }

  const result: FightResult = buildResult(
    finish,
    sides,
    scoreA,
    scoreB,
    config,
    rng,
  );

  return {
    engine_version: config.engine_version,
    seed,
    result,
    events,
    stats: { A: sides[0].fightStats, B: sides[1].fightStats },
  };
}

function buildResult(
  finish: { winner: 0 | 1; method: 'KO' | 'TKO' | 'SUB'; round: number; tick: number } | null,
  sides: [Side, Side],
  scoreA: number,
  scoreB: number,
  config: EngineConfig,
  rng: Rng,
): FightResult {
  const base = {
    round: finish?.round ?? config.rounds,
    tick: finish?.tick ?? config.rounds * config.ticks_per_round,
    timestamp_ms: (finish?.tick ?? config.rounds * config.ticks_per_round) * config.tick_ms,
  };

  if (finish) {
    const winnerLabel = actorLabel(finish.winner);
    return {
      winner: winnerLabel,
      method: finish.method,
      decided_by: 'finish',
      ...base,
      score_a: scoreA,
      score_b: scoreB,
      damage_a: round2(sides[0].totalDamage),
      damage_b: round2(sides[1].totalDamage),
      hp_a: round2(sides[0].hp),
      hp_b: round2(sides[1].hp),
      stamina_a: round2(sides[0].stamina),
      stamina_b: round2(sides[1].stamina),
    };
  }

  // Decision (docs/balance.md 4.5): scorecards, then damage tiebreak.
  let winner: 'A' | 'B' | 'DRAW';
  let decidedBy: FightResult['decided_by'];
  if (scoreA > scoreB) {
    winner = 'A';
    decidedBy = 'scorecards';
  } else if (scoreB > scoreA) {
    winner = 'B';
    decidedBy = 'scorecards';
  } else if (sides[0].totalDamage > sides[1].totalDamage) {
    winner = 'A';
    decidedBy = 'damage_tiebreak';
  } else if (sides[1].totalDamage > sides[0].totalDamage) {
    winner = 'B';
    decidedBy = 'damage_tiebreak';
  } else {
    winner = rng() < 0.5 ? 'A' : 'B';
    decidedBy = 'coin_flip';
  }

  return {
    winner,
    method: 'DEC',
    decided_by: decidedBy,
    ...base,
    score_a: scoreA,
    score_b: scoreB,
    damage_a: round2(sides[0].totalDamage),
    damage_b: round2(sides[1].totalDamage),
    hp_a: round2(sides[0].hp),
    hp_b: round2(sides[1].hp),
    stamina_a: round2(sides[0].stamina),
    stamina_b: round2(sides[1].stamina),
  };
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}
