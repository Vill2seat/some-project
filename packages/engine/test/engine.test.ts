import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ENGINE_CONFIG,
  DEFAULT_TACTICS,
  FAVORITE,
  STRIKER,
  UNDERDOG,
  WRESTLER,
  simulate,
} from '../src/index.js';

describe('determinism contract', () => {
  it('same seed and inputs produce a bit-identical log', () => {
    const a = simulate(STRIKER, WRESTLER, DEFAULT_TACTICS, DEFAULT_TACTICS, 12345);
    const b = simulate(STRIKER, WRESTLER, DEFAULT_TACTICS, DEFAULT_TACTICS, 12345);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('different seeds produce different fights', () => {
    const a = simulate(STRIKER, WRESTLER, undefined, undefined, 1);
    const b = simulate(STRIKER, WRESTLER, undefined, undefined, 2);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it('log carries engine version and seed (replay = stats_snapshot + version + seed)', () => {
    const log = simulate(STRIKER, WRESTLER, undefined, undefined, 777);
    expect(log.engine_version).toBe(DEFAULT_ENGINE_CONFIG.engine_version);
    expect(log.seed).toBe(777);
  });

  it('config engine_version flows into the log', () => {
    const cfg = { ...DEFAULT_ENGINE_CONFIG, engine_version: 2 };
    const log = simulate(STRIKER, WRESTLER, undefined, undefined, 1, cfg);
    expect(log.engine_version).toBe(2);
  });
});

describe('log contract', () => {
  it('events follow the [{tick, round, timestamp_ms, actor, action, result, damage, position}] shape', () => {
    const log = simulate(STRIKER, WRESTLER, undefined, undefined, 42);
    expect(log.events.length).toBeGreaterThan(0);
    for (const e of log.events) {
      expect(e.tick).toBeGreaterThanOrEqual(1);
      expect(e.round).toBeGreaterThanOrEqual(1);
      expect(e.timestamp_ms).toBe(e.tick * DEFAULT_ENGINE_CONFIG.tick_ms);
      expect(['A', 'B']).toContain(e.actor);
      expect(typeof e.action).toBe('string');
      expect(typeof e.result).toBe('string');
      expect(e.damage).toBeGreaterThanOrEqual(0);
      expect(['STANDUP', 'CLINCH', 'GROUND']).toContain(e.position);
    }
  });

  it('fight is 3 rounds x 60 ticks unless finished early', () => {
    const log = simulate(STRIKER, WRESTLER, undefined, undefined, 1001);
    if (log.result.method === 'DEC') {
      expect(log.events.every((e) => e.round <= 3)).toBe(true);
      expect(log.result.tick).toBe(180);
    } else {
      expect(log.result.round).toBeLessThanOrEqual(3);
    }
  });

  it('fighter characteristics never leak into the log', () => {
    // Numbers do not leave the server (AGENTS.md, vision 1.2): the replay log
    // goes to clients, so no characteristic may appear as a JSON key. Event
    // results like "td" (takedown landed) are fight events, not stats.
    const statKeys = [
      'punch_power', 'punch_acc', 'kicks', 'clinch', 'td', 'td_def',
      'sub', 'sub_def', 'wrestling', 'gnp', 'endurance', 'speed', 'chin',
    ];
    const log = simulate(STRIKER, WRESTLER, undefined, undefined, 5);
    const serialized = JSON.stringify(log);
    for (const key of statKeys) {
      expect(serialized.includes(`"${key}":`)).toBe(false);
    }
  });

  it('result carries public fight outcome only', () => {
    const { result } = simulate(STRIKER, WRESTLER, undefined, undefined, 6);
    expect(['KO', 'TKO', 'SUB', 'DEC']).toContain(result.method);
    expect(['A', 'B', 'DRAW']).toContain(result.winner);
    expect(result.score_a).toBeGreaterThanOrEqual(0);
    expect(result.hp_a).toBeLessThanOrEqual(100);
  });
});

describe('config-driven calibration', () => {
  it('KO never happens with ko_calibration = 0 (constants live in config, not code)', () => {
    const cfg = { ...DEFAULT_ENGINE_CONFIG, ko_calibration: 0 };
    for (let i = 0; i < 500; i++) {
      const { result } = simulate(STRIKER, WRESTLER, undefined, undefined, 2000 + i, cfg);
      expect(result.method).not.toBe('KO');
    }
  });
});

describe('traits', () => {
  it('a total favorite with composure + engine traits wins more than 90%', () => {
    const fav = { ...FAVORITE, traits: ['composure', 'engine'] };
    const N = 1000;
    let wins = 0;
    for (let i = 0; i < N; i++) {
      const { result } = simulate(fav, UNDERDOG, undefined, undefined, 3000 + i);
      if (result.winner === 'A') wins++;
    }
    expect(wins / N).toBeGreaterThan(0.9);
  });

  it('iron chin reduces knockouts taken', () => {
    const N = 4000;
    let koAgainstPlain = 0;
    let koAgainstIronChin = 0;
    for (let i = 0; i < N; i++) {
      const plain = simulate(STRIKER, WRESTLER, undefined, undefined, 4000 + i).result;
      const iron = simulate(
        STRIKER,
        { ...WRESTLER, traits: ['iron_chin'] },
        undefined,
        undefined,
        4000 + i,
      ).result;
      if (plain.method === 'KO') koAgainstPlain++;
      if (iron.method === 'KO') koAgainstIronChin++;
    }
    expect(koAgainstIronChin).toBeLessThan(koAgainstPlain);
  });
});
