/**
 * Deterministic seeded RNG. One instance per fight, fixed call order —
 * adding/removing a call changes behaviour and requires a new engine_version.
 */
export type Rng = () => number;

/** mulberry32: fast, good enough distribution, fully deterministic. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Weighted random pick; weights must be non-negative, total > 0. */
export function weightedRandom<T extends string>(
  weights: Record<T, number>,
  rng: Rng,
): T {
  let total = 0;
  for (const k of Object.keys(weights) as T[]) {
    const w = weights[k];
    if (w > 0) total += w;
  }
  let roll = rng() * total;
  for (const k of Object.keys(weights) as T[]) {
    const w = weights[k];
    if (w <= 0) continue;
    roll -= w;
    if (roll <= 0) return k;
  }
  // Numerical edge: return the last action with positive weight.
  const keys = (Object.keys(weights) as T[]).filter((k) => weights[k] > 0);
  const last = keys[keys.length - 1];
  return last !== undefined ? last : (Object.keys(weights)[0] as T);
}
