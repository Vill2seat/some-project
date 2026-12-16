import { describe, it, expect } from 'vitest';
import {
  bodyState,
  coachFeedback,
  conditionPhrase,
  deltaTier,
  injuryPhrase,
} from '../../src/domain/feedback.js';
import type { StatDeltas } from '../../src/domain/stats.js';

describe('coach feedback (docs/vision.md 1.3)', () => {
  const deltas: StatDeltas = { punch_power: 0.9, endurance: 0.4 };

  it('maps tiers: none/small/medium/large', () => {
    expect(deltaTier(0)).toBe('none');
    expect(deltaTier(0.1)).toBe('small');
    expect(deltaTier(0.5)).toBe('medium');
    expect(deltaTier(1.0)).toBe('large');
  });

  it('contains no digits for training/sparring/recovery (numbers never leak)', () => {
    for (const kind of ['training', 'sparring', 'recovery'] as const) {
      for (const lang of ['ru', 'en'] as const) {
        const phrase = coachFeedback(kind, deltas, 20, lang);
        expect(phrase).not.toMatch(/[0-9]/);
      }
    }
  });

  it('uses different wording for negligible progress', () => {
    const lowGain: StatDeltas = { punch_power: 0.03 };
    const phrase = coachFeedback('training', lowGain, 90, 'ru');
    expect(phrase).toContain('толку мало');
  });

  it('describes body state without numbers', () => {
    expect(bodyState(10)).toBe('fresh');
    expect(bodyState(40)).toBe('tired');
    expect(bodyState(70)).toBe('worn');
    expect(bodyState(95)).toBe('exhausted');
    expect(conditionPhrase(95, 'ru')).toContain('на пределе');
  });

  it('injury phrase reports days (functional info, allowed)', () => {
    expect(injuryPhrase({ kind: 'sparring', days_left: 3 }, 'ru')).toContain('3');
  });
});
