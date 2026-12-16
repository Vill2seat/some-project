import { mulberry32 } from '@mma-league/engine';
import type { Repo } from './repo.js';
import type { AppConfig } from '../config.js';
import { badRequest, cooldownError, conflict, notFound } from './errors.js';
import { hashSeed } from '../domain/character.js';
import {
  RECOVERY_TRAINING_ID,
} from '../domain/trainingsCatalog.js';
import {
  fatigueAfterRecovery,
  fatigueAfterSparring,
  fatigueAfterTraining,
  addDays,
  applyIdleDays,
  daysBetween,
  utcDateOf,
} from '../domain/fatigue.js';
import { gainForStat, type GainContext } from '../domain/training.js';
import {
  INJURY_KIND_SPARRING,
  INJURY_KIND_TRAINING,
  injuryUntilFrom,
  rollInjury,
} from '../domain/injury.js';
import { gymFactor as gymFactorFor } from '../domain/gym.js';
import { styleSynergy, type StatBlockLike, type StatDeltas, type StatKey } from '../domain/stats.js';
import {
  bodyState,
  coachFeedback,
  type ActionKind,
  type BodyState,
  type InjuryView,
} from '../domain/feedback.js';
import { SPARRING_GAIN_MULT, SPARRING_SAME_GYM_BONUS } from '../domain/sparring.js';

/**
 * Daily action pipeline (roadmap, stage 1): training / recovery / sparring
 * with NO gameplay limits (vision 1.2). Guards are technical only:
 * Idempotency-Key replay, 60s anti-spam cooldown. The body pays for greed:
 * fatigue accumulates and injuries happen by the docs/balance.md 4.2 model.
 */

const ACTION_TYPE_TRAINING = 1;
const ACTION_TYPE_SPARRING = 2;

export interface TrainingActionInput {
  training_id: number;
  place: 'home' | 'gym';
}

export interface SparringActionInput {
  training_id: number;
  partner_player_id?: number;
}

export interface DailyActionResult {
  result: ActionKind;
  coach: { ru: string; en: string };
  body_state: BodyState;
  injury: InjuryView | null;
  partner: { name: string } | null;
  actions_today: number;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export async function executeDailyAction(
  repo: Repo,
  cfg: AppConfig,
  userId: number,
  opts: {
    endpoint: string;
    idempotencyKey: string | undefined;
    kind: 'training' | 'sparring';
    input: TrainingActionInput | SparringActionInput;
  },
): Promise<DailyActionResult> {
  const player = await repo.findPlayerByUserId(userId);
  if (!player) throw notFound('no_character', 'Create a character first');
  const { endpoint, idempotencyKey, kind } = opts;

  if (!idempotencyKey) {
    throw badRequest('idempotency_key_required', 'Idempotency-Key header is required');
  }

  return repo.transaction(async (tx) => {
    // 0. Per-player serialization barrier: a concurrent request with the same
    // Idempotency-Key waits here, then replays the winner's stored response
    // instead of double-applying the effect (M2).
    await tx.lockPlayerForUpdate(player.id);

    // 1. Idempotent replay returns the stored response unchanged.
    const stored = await tx.findIdempotentResponse(player.id, endpoint, idempotencyKey);
    if (stored) {
      return stored.response as DailyActionResult;
    }

    const now = new Date();
    const today = utcDateOf(now);

    // 2. Technical cooldown between actions (anti-spam, not a gameplay rule).
    const lastAt = await tx.getLastActionAt(player.id);
    if (lastAt) {
      const elapsedMs = now.getTime() - lastAt.getTime();
      const cooldownMs = cfg.cooldownSeconds * 1000;
      if (elapsedMs < cooldownMs) {
        throw cooldownError(Math.ceil((cooldownMs - elapsedMs) / 1000));
      }
    }

    // 3. Lazy idle-day processing: fatigue decay, skip/injury form penalties.
    let fstate = await tx.getFatigueState(player.id);
    if (fstate.last_action) {
      const elapsed = daysBetween(fstate.last_action, today);
      if (elapsed > 0) {
        const playerRow = (await tx.findPlayerById(player.id))!;
        const idle = applyIdleDays(
          { fatigue: fstate.fatigue, form: playerRow.form, skippedDays: fstate.skipped_days },
          elapsed,
          fstate.last_action,
          fstate.injury_until,
        );
        fstate = { ...fstate, fatigue: idle.fatigue, skipped_days: idle.skippedDays };
        await tx.upsertFatigueState(fstate);
        await tx.updateForm(player.id, idle.form);
      }
    }

    // 4. Injury blocks daily actions until injury_until (inclusive).
    if (fstate.injury_until && today <= fstate.injury_until) {
      const daysLeft = daysBetween(today, fstate.injury_until) + 1;
      throw conflict('injured', 'Injured: daily actions are unavailable', {
        injury: {
          kind: fstate.injury_kind === INJURY_KIND_SPARRING ? 'sparring' : 'training',
          days_left: daysLeft,
        },
      });
    }

    // 5. Validate input and resolve the training.
    const trainingId = Number((opts.input as { training_id?: number }).training_id);
    if (!Number.isInteger(trainingId)) {
      throw badRequest('invalid_training', 'training_id is required');
    }
    const training = await tx.getTraining(trainingId);
    if (!training || !training.enabled) {
      throw badRequest('invalid_training', 'Unknown training');
    }
    const isRecovery = trainingId === RECOVERY_TRAINING_ID;
    if (kind === 'sparring' && isRecovery) {
      throw badRequest('invalid_training', 'Sparring needs a real training focus');
    }

    // 6. Place: gym requires membership.
    let gymId: number | null = null;
    let gymSpec: number | null = null;
    let activityRatio = 0;
    if (kind === 'training') {
      const place = (opts.input as TrainingActionInput).place;
      if (place !== 'home' && place !== 'gym') {
        throw badRequest('invalid_place', 'place must be "home" or "gym"');
      }
      if (place === 'gym') {
        const membership = await tx.findMembership(player.id);
        if (!membership) throw badRequest('no_gym', 'Join a gym to train there');
        gymId = membership.gym_id;
        const gym = await tx.findGymById(gymId);
        gymSpec = gym?.spec ?? null;
        const members = await tx.countGymMembers(gymId);
        const acted = await tx.countMembersActedSince(gymId, addDays(today, -1));
        activityRatio = members > 0 ? acted / members : 0;
      }
    }

    // 7. Sparring partner: same-gym player or system-picked comparable opponent.
    let partner: { id: number; name: string } | null = null;
    let sameGymPartner = false;
    if (kind === 'sparring') {
      const wantedId = (opts.input as SparringActionInput).partner_player_id;
      if (wantedId !== undefined) {
        const wanted = await tx.findPlayerById(Number(wantedId));
        if (!wanted) throw badRequest('invalid_partner', 'Unknown partner');
        const myMembership = await tx.findMembership(player.id);
        if (!myMembership) {
          throw badRequest('no_gym', 'Sparring with a chosen partner requires a gym');
        }
        const partnerMembership = await tx.findMembership(wanted.id);
        if (!partnerMembership || partnerMembership.gym_id !== myMembership.gym_id) {
          throw badRequest('partner_not_in_gym', 'Chosen partner must be in your gym');
        }
        partner = { id: wanted.id, name: wanted.name };
        sameGymPartner = true;
        gymId = myMembership.gym_id;
        const gym = await tx.findGymById(gymId);
        gymSpec = gym?.spec ?? null;
        const members = await tx.countGymMembers(gymId);
        const acted = await tx.countMembersActedSince(gymId, addDays(today, -1));
        activityRatio = members > 0 ? acted / members : 0;
      } else {
        partner = await tx.findSystemSparringPartner(player.id);
        if (!partner) throw badRequest('no_partner', 'No sparring partner available');
        const myMembership = await tx.findMembership(player.id);
        if (myMembership) {
          // Sparring in your own gym picks up the gym activity bonus too.
          gymId = myMembership.gym_id;
          const gym = await tx.findGymById(gymId);
          gymSpec = gym?.spec ?? null;
          const members = await tx.countGymMembers(gymId);
          const acted = await tx.countMembersActedSince(gymId, addDays(today, -1));
          activityRatio = members > 0 ? acted / members : 0;
        }
      }
    }

    // 8. Deterministic RNG stream for this action (seed stored implicitly via
    //    player/day/seq + server salt; not predictable from the outside).
    const seq = (await tx.countActionsOnDate(player.id, today)) + 1;
    const rng = mulberry32(hashSeed(`${player.id}:${today}:${seq}:${cfg.rngSalt}`));

    // 9. Compute stat deltas.
    const statsRow = (await tx.getStats(player.id))!;
    const earned = await tx.statHistorySums(player.id);
    const stats = statsRow.stats as unknown as StatBlockLike;
    const deltas: StatDeltas = {};
    const endur = stats.endurance ?? 25;
    if (!isRecovery) {
      const baseGainMult = kind === 'sparring' ? SPARRING_GAIN_MULT : 1;
      for (const [statKey, weight] of Object.entries(training.effects) as [StatKey, number][]) {
        if (!weight) continue;
        const ctx: GainContext = {
          potential: statsRow.potential[statKey] ?? 60,
          earned: earned[statKey] ?? 0,
          fatigue: fstate.fatigue,
          styleSynergy: styleSynergy(player.style, statKey),
          gymFactor:
            gymId !== null ? gymFactorFor(activityRatio, gymSpec, statKey) : 1,
          baseGainMult,
          variance: 0.85 + rng() * 0.3,
        };
        let delta = gainForStat(weight, ctx);
        if (kind === 'sparring' && sameGymPartner) {
          delta *= SPARRING_SAME_GYM_BONUS;
        }
        deltas[statKey] = delta;
      }
    } else {
      deltas.endurance = 0.3; // docs/balance.md 4.2: recovery grants endurance +0.3
    }

    // 10. Fatigue and monotony bookkeeping.
    const fatigueAfter = isRecovery
      ? fatigueAfterRecovery(fstate.fatigue)
      : kind === 'sparring'
        ? fatigueAfterSparring(fstate.fatigue, endur)
        : fatigueAfterTraining(fstate.fatigue, training.intensity, endur);
    let streak = fstate.same_training_streak;
    if (fstate.last_training_id === trainingId) {
      if (fstate.last_action === today) {
        streak = Math.max(1, streak);
      } else if (fstate.last_action !== null && daysBetween(fstate.last_action, today) === 1) {
        // Consecutive day on the same training: the streak grows.
        streak = streak + 1;
      } else {
        // A gap of 1+ idle days breaks the day-based streak (monotony resets).
        streak = 1;
      }
    } else if (fstate.last_action === today && fstate.last_training_id !== null) {
      // Same day, different training: the day-based streak does not grow.
      streak = 1;
    } else {
      streak = 1;
    }
    const sparringDates = (
      kind === 'sparring' ? [...fstate.sparring_dates, today] : fstate.sparring_dates
    ).slice(-7);

    // 11. Injury roll (recovery never injures).
    let injuryUntil: string | null = null;
    let injuryKind: number | null = null;
    let injuryDays = 0;
    if (!isRecovery) {
      const roll = rollInjury(
        {
          intensity: training.intensity,
          sameTrainingStreak: streak,
          seqInDay: seq,
          avgStat: avgOf(stats),
          careerActions: await tx.countAllActions(player.id),
          isSparring: kind === 'sparring',
          sparringYesterday: fstate.sparring_dates.includes(addDays(today, -1)),
          fatigueAfter,
        },
        rng,
      );
      if (roll.injured) {
        injuryDays = roll.days;
        // The rolled duration is the exact number of blocked days (inclusive
        // injury_until): 2..4 normal, 5..10 overload (docs/balance.md 4.2).
        injuryUntil = injuryUntilFrom(today, injuryDays);
        injuryKind = kind === 'sparring' ? INJURY_KIND_SPARRING : INJURY_KIND_TRAINING;
      }
    }

    // 12. Persist: earned fractions to stat_history, integers to player_stats.
    const historyDelta: Record<string, number> = {};
    const newStats: Record<string, number> = { ...stats };
    for (const [statKey, delta] of Object.entries(deltas) as [StatKey, number][]) {
      historyDelta[statKey] = round3(delta);
      const before = earned[statKey] ?? 0;
      const after = before + delta;
      const move = Math.floor(after) - Math.floor(before);
      if (move !== 0) {
        newStats[statKey] = Math.max(1, Math.min(100, (stats[statKey] ?? 20) + move));
      }
    }
    if (Object.keys(historyDelta).length > 0) {
      const ok = await tx.updateStatsOptimistic(player.id, newStats, statsRow.version);
      if (!ok) throw conflict('concurrent_update', 'Stats changed concurrently, retry');
      await tx.insertStatHistory(player.id, today, historyDelta, trainingId);
    }

    const nextFatigueState = {
      ...fstate,
      fatigue: fatigueAfter,
      last_action: today,
      last_training_id: trainingId,
      same_training_streak: streak,
      sparring_dates: sparringDates,
      injury_until: injuryUntil,
      injury_kind: injuryKind,
      skipped_days: 0,
    };
    await tx.upsertFatigueState(nextFatigueState);
    await tx.insertDailyAction({
      player_id: player.id,
      action_date: today,
      seq_in_day: seq,
      action_type: kind === 'sparring' ? ACTION_TYPE_SPARRING : ACTION_TYPE_TRAINING,
      training_id: trainingId,
      fatigue_after: fatigueAfter,
      result: { deltas: historyDelta, injury_days: injuryDays, place: gymId !== null ? 'gym' : 'home' },
    });

    // 13. Coach feedback (no numbers leave the server).
    const coach = {
      ru: coachFeedback(
        isRecovery ? 'recovery' : kind,
        deltas,
        fatigueAfter,
        'ru',
      ),
      en: coachFeedback(isRecovery ? 'recovery' : kind, deltas, fatigueAfter, 'en'),
    };
    const response: DailyActionResult = {
      result: isRecovery ? 'recovery' : kind,
      coach,
      body_state: bodyState(fatigueAfter),
      injury:
        injuryUntil !== null
          ? { kind: injuryKind === INJURY_KIND_SPARRING ? 'sparring' : 'training', days_left: injuryDays }
          : null,
      partner: kind === 'sparring' && partner ? { name: partner.name } : null,
      actions_today: seq,
    };
    await tx.saveIdempotentResponse(player.id, endpoint, idempotencyKey, 200, response);
    return response;
  });
}

function avgOf(stats: StatBlockLike): number {
  let sum = 0;
  let n = 0;
  for (const v of Object.values(stats)) {
    sum += v;
    n++;
  }
  return n > 0 ? sum / n : 0;
}
