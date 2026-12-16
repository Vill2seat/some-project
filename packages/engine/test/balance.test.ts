import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TACTICS,
  EQUAL_A,
  EQUAL_B,
  FAVORITE,
  STRIKER,
  TACTICS_SPRAWL,
  TACTICS_TD_PRESSURE,
  UNDERDOG,
  WRESTLER,
  aggregate,
  simulate,
} from '../src/index.js';

/**
 * Balance regression shield (docs/balance.md 4.6, mma-engine skill).
 *
 * Every corridor test runs a fixed batch of seeded simulations and FAILS when
 * the winrate leaves the corridor. Seeds are fixed, so the tests are fully
 * deterministic: a failure always means the engine or the config changed, not
 * statistical noise.
 *
 * TODO(balance): ko_calibration stays at the prototype value 0.75; docs 4.6
 * targets 0.45 to keep finishes at 30-35% after alpha data arrives. The
 * finish-share corridor below is intentionally loose (25-40%) — do not retune
 * the constant silently (docs/balance.md 4.9 open questions).
 */

function batch(
  a = EQUAL_A,
  b = EQUAL_B,
  ta = DEFAULT_TACTICS,
  tb = DEFAULT_TACTICS,
  n = 10000,
) {
  const outcomes = [];
  for (let i = 0; i < n; i++) {
    const { result } = simulate(a, b, ta, tb, 90000 + i);
    outcomes.push(result);
  }
  return aggregate(n, outcomes);
}

describe('balance corridors (docs/balance.md 4.6)', () => {
  it(
    'equal fighters: 50% +/- 3 (10 000 sims)',
    { timeout: 120_000 },
    () => {
      const r = batch(EQUAL_A, EQUAL_B, DEFAULT_TACTICS, DEFAULT_TACTICS, 10000);
      expect(r.winA).toBeGreaterThan(0.47);
      expect(r.winA).toBeLessThan(0.53);
      expect(r.finishShare).toBeGreaterThan(0.25);
      expect(r.finishShare).toBeLessThan(0.4);
    },
  );

  it(
    'striker vs wrestler, both default tactics: 58% +/- 5 (10 000 sims)',
    { timeout: 120_000 },
    () => {
      const r = batch(STRIKER, WRESTLER, DEFAULT_TACTICS, DEFAULT_TACTICS, 10000);
      expect(r.winA).toBeGreaterThan(0.53);
      expect(r.winA).toBeLessThan(0.63);
      expect(r.finishShare).toBeGreaterThan(0.25);
      expect(r.finishShare).toBeLessThan(0.4);
    },
  );

  it(
    'wrestler pressures with TD 0.45: striker drops to ~49% +/- 5 (5 000 sims)',
    { timeout: 120_000 },
    () => {
      const r = batch(STRIKER, WRESTLER, DEFAULT_TACTICS, TACTICS_TD_PRESSURE, 5000);
      expect(r.winA).toBeGreaterThan(0.44);
      expect(r.winA).toBeLessThan(0.54);
    },
  );

  it(
    'striker answers with sprawl: back up to ~55% +/- 5 (5 000 sims)',
    { timeout: 120_000 },
    () => {
      const r = batch(STRIKER, WRESTLER, TACTICS_SPRAWL, TACTICS_TD_PRESSURE, 5000);
      expect(r.winA).toBeGreaterThan(0.498);
      expect(r.winA).toBeLessThan(0.598);
    },
  );

  it(
    'rock-paper-scissors ordering: default > sprawl > td-pressure for the striker',
    { timeout: 120_000 },
    () => {
      const def = batch(STRIKER, WRESTLER, DEFAULT_TACTICS, DEFAULT_TACTICS, 3000);
      const td = batch(STRIKER, WRESTLER, DEFAULT_TACTICS, TACTICS_TD_PRESSURE, 3000);
      const sprawl = batch(STRIKER, WRESTLER, TACTICS_SPRAWL, TACTICS_TD_PRESSURE, 3000);
      expect(def.winA).toBeGreaterThan(sprawl.winA);
      expect(sprawl.winA).toBeGreaterThan(td.winA);
    },
  );

  it(
    'total favorite (85-90) vs raw underdog (20-35): favorite wins > 90% (3 000 sims)',
    { timeout: 120_000 },
    () => {
      const r = batch(FAVORITE, UNDERDOG, DEFAULT_TACTICS, DEFAULT_TACTICS, 3000);
      expect(r.winA).toBeGreaterThan(0.9);
    },
  );
});
