#!/usr/bin/env node
/**
 * Load test (docs/roadmap.md stage 2): 10 000 engine bouts in batches —
 * the same work one scheduler run performs for a 128 grid (127 matches)
 * scaled up. Measures wall time and per-batch latency to prove the grid
 * throughput target (a 128 season = 7 rounds x up to 64 bouts) has an order
 * of magnitude headroom on staging-class hardware.
 *
 * Usage: node apps/backend/scripts/loadtest.mjs [total=10000] [batch=64]
 */
import { DEFAULT_TACTICS, simulate } from '../../../packages/engine/dist/index.js';
import { BEGINNER_STATS, BEGINNER_STATS_B } from './loadtest-fixtures.mjs';

const total = Number(process.argv[2] ?? 10000);
const batchSize = Number(process.argv[3] ?? 64);

function makeFighterInput(name, stats) {
  return { name, stats, traits: [], style: 'balanced', form: 100 };
}

const a = makeFighterInput('Load A', BEGINNER_STATS);
const b = makeFighterInput('Load B', BEGINNER_STATS_B);

const started = process.hrtime.bigint();
let maxBatchMs = 0;
let decided = 0;

for (let done = 0; done < total; done += batchSize) {
  const count = Math.min(batchSize, total - done);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < count; i++) {
    const seed = 1_000_000 + done + i;
    const log = simulate(a, b, DEFAULT_TACTICS, DEFAULT_TACTICS, seed);
    if (log.result.winner !== 'DRAW') decided += 1;
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  maxBatchMs = Math.max(maxBatchMs, ms);
}

const totalMs = Number(process.hrtime.bigint() - started) / 1e6;
const perFight = totalMs / total;

console.log('=== Fight Engine load test ===');
console.log(`bouts:        ${total} (batches of ${batchSize})`);
console.log(`wall time:    ${totalMs.toFixed(0)} ms`);
console.log(`per bout:     ${perFight.toFixed(3)} ms`);
console.log(`max batch:    ${maxBatchMs.toFixed(1)} ms (a round of 64 in the worst case)`);
console.log(`decided:      ${decided}/${total} (rest: draws resolved by seed)`);
console.log('');
console.log('Season 128 reference: 127 bouts total, worst round 64 bouts.');
console.log(`Projected worst round: ${(maxBatchMs).toFixed(1)} ms, full season: ${(127 * perFight).toFixed(0)} ms.`);
if (maxBatchMs > 60_000) {
  console.error('FAIL: worst round exceeds 60 s');
  process.exit(1);
}
console.log('OK: no timeouts expected at scheduler scale.');
