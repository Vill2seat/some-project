import type { StatKey } from './stats.js';

export interface TrainingDef {
  id: number;
  name: { ru: string; en: string };
  intensity: number;
  effects: Partial<Record<StatKey, number>>;
  enabled: boolean;
}

export const RECOVERY_TRAINING_ID = 16;

/**
 * Training catalog seeded into the `trainings` table (migration 0002).
 * MemoryRepo serves this exact list; a PG integration test asserts the DB
 * seed matches it, so the two stay in sync.
 */
export const TRAININGS_CATALOG: TrainingDef[] = [
  { id: 1, name: { ru: 'Работа на мешке', en: 'Heavy bag work' }, intensity: 25, effects: { punch_power: 1.0, endurance: 0.3 }, enabled: true },
  { id: 2, name: { ru: 'Лапы и точность', en: 'Pads and accuracy' }, intensity: 25, effects: { punch_acc: 1.0, punch_power: 0.4 }, enabled: true },
  { id: 3, name: { ru: 'Работа ног', en: 'Footwork' }, intensity: 25, effects: { speed: 1.0, endurance: 0.4 }, enabled: true },
  { id: 4, name: { ru: 'Лоу-кики и колени', en: 'Low kicks and knees' }, intensity: 25, effects: { kicks: 1.0, clinch: 0.4 }, enabled: true },
  { id: 5, name: { ru: 'Работа в клинче', en: 'Clinch work' }, intensity: 25, effects: { clinch: 1.0, wrestling: 0.4 }, enabled: true },
  { id: 6, name: { ru: 'Переводы', en: 'Takedowns' }, intensity: 25, effects: { td: 1.0, wrestling: 0.5 }, enabled: true },
  { id: 7, name: { ru: 'Защита переводов', en: 'Takedown defense' }, intensity: 25, effects: { td_def: 1.0, speed: 0.3 }, enabled: true },
  { id: 8, name: { ru: 'Сабмишны', en: 'Submissions' }, intensity: 25, effects: { sub: 1.0, sub_def: 0.4 }, enabled: true },
  { id: 9, name: { ru: 'Защита от сабмишнов', en: 'Submission defense' }, intensity: 25, effects: { sub_def: 1.0, clinch: 0.3 }, enabled: true },
  { id: 10, name: { ru: 'Партер и грэн-энд-паунд', en: 'Ground and pound' }, intensity: 25, effects: { gnp: 1.0, wrestling: 0.4 }, enabled: true },
  { id: 11, name: { ru: 'Кардио', en: 'Cardio' }, intensity: 25, effects: { endurance: 1.0 }, enabled: true },
  { id: 12, name: { ru: 'Шея и челюсть', en: 'Neck and jaw' }, intensity: 25, effects: { chin: 1.0, endurance: 0.3 }, enabled: true },
  { id: 13, name: { ru: 'Взрывная работа', en: 'Explosive work' }, intensity: 45, effects: { speed: 1.0, punch_power: 0.5 }, enabled: true },
  { id: 14, name: { ru: 'Лёгкая техника', en: 'Light technique' }, intensity: 10, effects: { punch_acc: 0.5, kicks: 0.5, sub_def: 0.5 }, enabled: true },
  { id: 15, name: { ru: 'Лёгкое кардио', en: 'Light cardio' }, intensity: 10, effects: { endurance: 0.7, speed: 0.3 }, enabled: true },
  { id: RECOVERY_TRAINING_ID, name: { ru: 'Восстановление', en: 'Recovery' }, intensity: 0, effects: {}, enabled: true },
];

/** Group a training belongs to, derived from its dominant effect (no extra column). */
export type TrainingCategory = 'striking' | 'grappling' | 'wrestling' | 'physical';

const CATEGORY_BY_STAT: Record<StatKey, TrainingCategory> = {
  punch_power: 'striking',
  punch_acc: 'striking',
  kicks: 'striking',
  clinch: 'wrestling',
  td: 'wrestling',
  td_def: 'wrestling',
  wrestling: 'wrestling',
  gnp: 'wrestling',
  sub: 'grappling',
  sub_def: 'grappling',
  endurance: 'physical',
  speed: 'physical',
  chin: 'physical',
};

export function trainingCategory(effects: Partial<Record<StatKey, number>>): TrainingCategory {
  let best: TrainingCategory = 'physical';
  let bestWeight = -1;
  for (const [stat, weight] of Object.entries(effects) as [StatKey, number][]) {
    if (weight > bestWeight) {
      bestWeight = weight;
      best = CATEGORY_BY_STAT[stat]!;
    }
  }
  return best;
}

/** Intensity as a qualitative label — the raw 10/25/45 never leaves the server. */
export type IntensityLabel = 'light' | 'medium' | 'heavy' | 'recovery';

export function intensityLabel(intensity: number): IntensityLabel {
  if (intensity <= 0) return 'recovery';
  if (intensity <= 10) return 'light';
  if (intensity <= 25) return 'medium';
  return 'heavy';
}
