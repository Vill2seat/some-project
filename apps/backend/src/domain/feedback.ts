import type { StatDeltas, StatKey } from './stats.js';

/**
 * Qualitative feedback (docs/vision.md 1.3): server-side mapping of stat
 * deltas, fatigue and injuries into coach phrases. Numeric stats, deltas,
 * fatigue and form NEVER leave the server — only these words do.
 */

export type Lang = 'ru' | 'en';

const STAT_LABELS: Record<StatKey, { ru: string; en: string }> = {
  punch_power: { ru: 'сила удара', en: 'punching power' },
  punch_acc: { ru: 'точность', en: 'accuracy' },
  kicks: { ru: 'удары ногами', en: 'kicks' },
  clinch: { ru: 'работа в клинче', en: 'clinch work' },
  td: { ru: 'переводы', en: 'takedowns' },
  td_def: { ru: 'защита от переводов', en: 'takedown defense' },
  sub: { ru: 'сабмишны', en: 'submissions' },
  sub_def: { ru: 'защита от сабмишнов', en: 'submission defense' },
  wrestling: { ru: 'борьба', en: 'wrestling' },
  gnp: { ru: 'работа в партере', en: 'ground and pound' },
  endurance: { ru: 'выносливость', en: 'endurance' },
  speed: { ru: 'скорость', en: 'speed' },
  chin: { ru: 'прочность', en: 'durability' },
};

export function statLabel(stat: StatKey, lang: Lang): string {
  return STAT_LABELS[stat]![lang];
}

/** Granularity tiers — tunable, calibrated on alpha (vision 1.3). */
export const TIER_SMALL = 0.25;
export const TIER_MEDIUM = 0.7;

type Tier = 'none' | 'small' | 'medium' | 'large';

export function deltaTier(delta: number): Tier {
  if (delta < 0.05) return 'none';
  if (delta < TIER_SMALL) return 'small';
  if (delta < TIER_MEDIUM) return 'medium';
  return 'large';
}

const TIER_WORDS: Record<Exclude<Tier, 'none'>, Record<Lang, string>> = {
  small: { ru: 'чуть-чуть прибавил', en: 'moved slightly' },
  medium: { ru: 'заметно прибавил', en: 'improved noticeably' },
  large: { ru: 'прибавил ощутимо', en: 'took a big step up' },
};

const TIERS_RU: Record<Exclude<Tier, 'none'>, string> = {
  small: 'незначительно',
  medium: 'заметно',
  large: 'сильно',
};

export type BodyState = 'fresh' | 'tired' | 'worn' | 'exhausted';

export function bodyState(fatigue: number): BodyState {
  if (fatigue < 30) return 'fresh';
  if (fatigue < 60) return 'tired';
  if (fatigue < 85) return 'worn';
  return 'exhausted';
}

const BODY_PHRASES: Record<BodyState, Record<Lang, string>> = {
  fresh: { ru: 'Ты сегодня выглядишь свежим', en: 'You look fresh today' },
  tired: { ru: 'Ты подустал — ноги тяжелеют', en: 'You are getting tired — legs feel heavy' },
  worn: { ru: 'Ты измотан, организму нужен отдых', en: 'You are worn out, your body needs rest' },
  exhausted: {
    ru: 'Тело на пределе — тренер настойчиво советует восстановление',
    en: 'Your body is at its limit — the coach strongly advises recovery',
  },
};

const BODY_STATE_LABELS: Record<BodyState, Record<Lang, string>> = {
  fresh: { ru: 'бодр', en: 'fresh' },
  tired: { ru: 'устал', en: 'tired' },
  worn: { ru: 'измотан', en: 'worn out' },
  exhausted: { ru: 'на пределе', en: 'at the limit' },
};

export function bodyStateLabel(state: BodyState, lang: Lang): string {
  return BODY_STATE_LABELS[state]![lang];
}

export type ActionKind = 'training' | 'sparring' | 'recovery';

function gainsSentence(deltas: StatDeltas, lang: Lang): string | null {
  const parts: string[] = [];
  for (const [key, delta] of Object.entries(deltas) as [StatKey, number][]) {
    const tier = deltaTier(delta);
    if (tier === 'none') continue;
    if (lang === 'ru') {
      parts.push(`${statLabel(key, 'ru')} — ${TIERS_RU[tier]}`);
    } else {
      parts.push(`${statLabel(key, 'en')} ${TIER_WORDS[tier]!.en}`);
    }
  }
  if (parts.length === 0) return null;
  return lang === 'ru' ? `Прибавка: ${parts.join(', ')}.` : `Progress: ${parts.join(', ')}.`;
}

/** Coach feedback after a daily action. Contains no numbers by construction. */
export function coachFeedback(
  kind: ActionKind,
  deltas: StatDeltas,
  fatigue: number,
  lang: Lang,
): string {
  const body = BODY_PHRASES[bodyState(fatigue)]![lang];
  if (kind === 'recovery') {
    return lang === 'ru'
      ? `Хорошая работа над восстановлением. ${body}.`
      : `Good recovery session. ${body}.`;
  }
  const gains = gainsSentence(deltas, lang);
  if (!gains) {
    return lang === 'ru'
      ? `${kind === 'sparring' ? 'Спарринг' : 'Работа'} шла тяжело, толку мало — усталость берёт своё. ${body}.`
      : `The ${kind === 'sparring' ? 'sparring' : 'session'} went hard with little to show — fatigue is catching up. ${body}.`;
  }
  return `${gains} ${body}.`;
}

/** Standalone body-state sentence for /v1/me. */
export function conditionPhrase(fatigue: number, lang: Lang): string {
  return BODY_PHRASES[bodyState(fatigue)]![lang];
}

export interface InjuryView {
  kind: 'training' | 'sparring';
  days_left: number;
}

export function injuryPhrase(injury: InjuryView, lang: Lang): string {
  const kind = injury.kind === 'sparring' ? (lang === 'ru' ? 'на спарринге' : 'in sparring') : '';
  if (lang === 'ru') {
    return `Травма${kind ? ' ' + kind : ''}: тренировки недоступны, врач говорит ещё ${injury.days_left} дн.`;
  }
  return `Injured${kind ? ' ' + kind : ''}: no training, the doctor says ${injury.days_left} more day(s).`;
}
