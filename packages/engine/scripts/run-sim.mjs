#!/usr/bin/env node
/**
 * Batch simulator CLI (roadmap stage 0: "Fight Engine в консоли: 10 000
 * симуляций"). Prints the winrate/method table for the reference scenarios.
 *
 * Usage: npm run sim [-- <fights-per-scenario>]
 */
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
  fmtPct,
  simulate,
} from '../dist/index.js';

const n = Number(process.argv[2] ?? 10000);

function run(label, a, b, ta = DEFAULT_TACTICS, tb = DEFAULT_TACTICS, count = n) {
  const outcomes = [];
  for (let i = 0; i < count; i++) {
    outcomes.push(simulate(a, b, ta, tb, 90000 + i).result);
  }
  const r = aggregate(count, outcomes);
  const row = [
    label.padEnd(42),
    fmtPct(r.winA).padStart(7),
    (fmtPct(r.ko) + '/' + fmtPct(r.tko)).padStart(12),
    fmtPct(r.sub).padStart(7),
    fmtPct(r.dec).padStart(7),
    fmtPct(r.finishShare).padStart(8),
    r.avgRounds.toFixed(2).padStart(7),
  ];
  console.log(row.join(' | '));
}

console.log(`Batch simulator — ${n} fights per scenario, seeds 90000..${90000 + n - 1}`);
console.log(
  'scenario'.padEnd(42), '|',
  'win A'.padStart(6), '|',
  'KO/TKO'.padStart(11), '|',
  'SUB'.padStart(6), '|',
  'DEC'.padStart(6), '|',
  'finish'.padStart(7), '|',
  'rounds',
);
console.log('-'.repeat(110));

run('Equal vs equal (sanity)', EQUAL_A, EQUAL_B);
run('Striker vs wrestler (both default)', STRIKER, WRESTLER);
run('Striker vs wrestler (TD 0.45 pressure)', STRIKER, WRESTLER, DEFAULT_TACTICS, TACTICS_TD_PRESSURE);
run('Striker (sprawl) vs wrestler (TD 0.45)', STRIKER, WRESTLER, TACTICS_SPRAWL, TACTICS_TD_PRESSURE);
run('Total favorite vs underdog', FAVORITE, UNDERDOG);
