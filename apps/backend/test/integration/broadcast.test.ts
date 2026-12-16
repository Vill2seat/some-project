import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { WebSocket } from 'ws';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { FsStorage } from '../../src/service/storage.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { buildServer } from '../../src/app.js';
import { attachBroadcast } from '../../src/broadcast.js';
import { register } from '../../src/service/authService.js';
import { createCharacter } from '../../src/service/playerService.js';
import type { FastifyInstance } from 'fastify';

/**
 * Fight broadcast (docs/roadmap.md stage 2): the WSS endpoint replays a
 * stored fight log at the pace of the event timestamps to each participant,
 * and rejects everyone else. Timing assertions use generous tolerances:
 * setTimeout is only guaranteed as a lower bound, but the test must still
 * fail when the whole log is flushed at once.
 */

const cfg: AppConfig = loadConfig({
  JWT_SECRET: 'broadcast-test-secret',
  RNG_SALT: 'broadcast-test-salt',
});

let app: FastifyInstance;
let repo: MemoryRepo;
let storage: FsStorage;
let baseUrl = '';
let fighterAToken = '';
let fighterBToken = '';
let outsiderToken = '';
let fighterAUserId = 0;
let fighterBUserId = 0;
let fighterAPlayerId = 0;
let fighterBPlayerId = 0;
let fightId = 0;
const PORT = 10000 + (process.pid % 20000);

interface Received {
  type: string;
  at: number;
  [key: string]: unknown;
}

function streamUrl(fight: number, query = ''): string {
  return `ws://127.0.0.1:${PORT}/v1/fights/${fight}/stream${query}`;
}

/** Collect messages until the server closes the socket. */
function collect(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ messages: Received[]; closeCode: number }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    const messages: Received[] = [];
    const fail = setTimeout(() => {
      ws.terminate();
      reject(new Error('broadcast did not finish in time'));
    }, 5000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as Record<string, unknown>;
      messages.push({ ...(msg as object), type: msg.type as string, at: Date.now() } as Received);
    });
    ws.on('close', (code) => {
      clearTimeout(fail);
      resolve({ messages, closeCode: code });
    });
    ws.on('error', (err) => {
      clearTimeout(fail);
      reject(err);
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface EventReceived {
  index: number;
  at: number;
}

/** Collect event messages (index + arrival time) until the server closes. */
function collectWithEvents(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ events: EventReceived[]; closeCode: number }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    const events: EventReceived[] = [];
    const fail = setTimeout(() => {
      ws.terminate();
      reject(new Error('broadcast did not finish in time'));
    }, 5000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as { type: string; index?: number };
      if (msg.type === 'event') events.push({ index: msg.index!, at: Date.now() });
    });
    ws.on('close', (code) => {
      clearTimeout(fail);
      resolve({ events, closeCode: code });
    });
    ws.on('error', (err) => {
      clearTimeout(fail);
      reject(err);
    });
  });
}

beforeAll(async () => {
  repo = new MemoryRepo();
  storage = new FsStorage(join(tmpdir(), `mma-broadcast-test-${process.pid}-${Date.now()}`));
  app = buildServer({ repo, config: cfg, storage, disableRateLimit: true });
  attachBroadcast(app, { repo, storage, pace: 1 });
  await app.listen({ port: PORT, host: '127.0.0.1' });
  await app.ready();
  baseUrl = 'ws://127.0.0.1';
  void baseUrl;

  // Two fighters and one outsider, all through the public flow.
  const users: { token: string; userId: number; playerId: number }[] = [];
  for (const device of ['bc-a', 'bc-b', 'bc-outsider']) {
    const reg = await register(repo, cfg, { device_id: device });
    await createCharacter(repo, cfg, reg.userId, {
      name: `BC ${device}`,
      background: 'boxing',
      traits: ['iron_chin'],
      allocation: { speed: 5, chin: 5 },
      style: 'striker',
    });
    const player = (await repo.findPlayerByUserId(reg.userId))!;
    users.push({
      token: app.jwt.sign({ sub: String(reg.userId) }),
      userId: reg.userId,
      playerId: player.id,
    });
  }
  fighterAToken = users[0]!.token;
  fighterBToken = users[1]!.token;
  outsiderToken = users[2]!.token;
  fighterAUserId = users[0]!.userId;
  fighterBUserId = users[1]!.userId;
  fighterAPlayerId = users[0]!.playerId;
  fighterBPlayerId = users[1]!.playerId;

  // A finished fight with a 4-event log; gaps 40/70/70 ms.
  const events = [
    { timestamp_ms: 0, kind: 'round_start' },
    { timestamp_ms: 40, kind: 'strike' },
    { timestamp_ms: 110, kind: 'takedown' },
    { timestamp_ms: 180, kind: 'round_end' },
  ];
  const url = await storage.put(`fights/test-${process.pid}.json`, JSON.stringify(events));
  fightId = await repo.insertFight({
    tournament_id: null,
    bracket_id: null,
    fighter_a: fighterAPlayerId,
    fighter_b: fighterBPlayerId,
    stats_snapshot: {},
    tactics_snapshot: {},
    engine_version: 1,
    engine_seed: 1,
    result: { winner: fighterAPlayerId },
    events_url: url,
  });
});

afterAll(async () => {
  await app.close();
});

describe('fight broadcast', () => {
  /** Fresh anchor so a test connecting right away sees the whole replay. */
  function resetAnchor(): Date {
    const anchor = new Date();
    repo.fights.get(fightId)!.simulated_at = anchor;
    return anchor;
  }

  it('replays the log to a participant on the unified timeline', async () => {
    const anchor = resetAnchor();
    const { messages, closeCode } = await collect(streamUrl(fightId), {
      authorization: `Bearer ${fighterAToken}`,
    });

    expect(closeCode).toBe(1000);
    expect(messages[0]!.type).toBe('meta');
    expect(messages[messages.length - 1]!.type).toBe('end');
    const events = messages.filter((m) => m.type === 'event');
    expect(events).toHaveLength(4);

    // Unified timeline: event i is delivered at anchor + timestamp_ms
    // (lower bound minus small scheduler slack, generous upper bound).
    const stamps = [0, 40, 110, 180];
    for (let i = 0; i < stamps.length; i++) {
      const sinceAnchor = events[i]!.at - anchor.getTime();
      expect(sinceAnchor, `event ${i} delivery`).toBeGreaterThanOrEqual(stamps[i]! - 15);
      expect(sinceAnchor, `event ${i} delivery`).toBeLessThan(stamps[i]! + 1000);
    }
    // Not flushed at once: the spread covers most of the fight duration.
    expect(events[3]!.at - events[0]!.at).toBeGreaterThanOrEqual(125);
  });

  it('gives the second participant the same unified replay', async () => {
    resetAnchor();
    const { messages, closeCode } = await collect(streamUrl(fightId), {
      authorization: `Bearer ${fighterBToken}`,
    });
    expect(closeCode).toBe(1000);
    expect(messages.filter((m) => m.type === 'event')).toHaveLength(4);
  });

  it('a client joining mid-fight fast-forwards to the live position', async () => {
    // Anchor 150 ms in the past: events at 0 and 40 ms are already history.
    repo.fights.get(fightId)!.simulated_at = new Date(Date.now() - 150);
    const { messages, closeCode } = await collect(streamUrl(fightId), {
      authorization: `Bearer ${fighterAToken}`,
    });
    expect(closeCode).toBe(1000);
    const meta = messages[0]! as unknown as { cursor: number };
    expect(meta.cursor).toBeGreaterThanOrEqual(1); // skipped the past
    const indexes = messages
      .filter((m) => m.type === 'event')
      .map((m) => (m as unknown as { index: number }).index);
    // Only the events still in the future at join time were delivered.
    expect(indexes.every((i) => i >= meta.cursor)).toBe(true);
    expect(indexes).not.toContain(0);
  });

  it('two clients joining at different times see the same state at the same wall-clock moment', async () => {
    resetAnchor();
    // Client A joins immediately, client B 150 ms later (mid-fight, after
    // the events at ts 0 and 40 ms are history).
    const aPromise = collectWithEvents(streamUrl(fightId), {
      authorization: `Bearer ${fighterAToken}`,
    });
    await sleep(150);
    const bPromise = collectWithEvents(streamUrl(fightId), {
      authorization: `Bearer ${fighterBToken}`,
    });
    const [a, b] = await Promise.all([aPromise, bPromise]);

    // B joined late and missed the earliest events...
    const aIndexes = a.events.map((e) => e.index);
    const bIndexes = b.events.map((e) => e.index);
    expect(bIndexes.length).toBeLessThan(aIndexes.length);
    // ...but for every event B received, A received it at the same
    // wall-clock moment (unified anchor, not per-connection pacing).
    const aAt = new Map(a.events.map((e) => [e.index, e.at]));
    for (const e of b.events) {
      const diff = Math.abs(e.at - aAt.get(e.index)!);
      expect(diff, `event ${e.index} wall-clock drift`).toBeLessThan(80);
    }
  });

  it('a client joining after the end gets the whole log at once', async () => {
    repo.fights.get(fightId)!.simulated_at = new Date(Date.now() - 10_000);
    const started = Date.now();
    const { messages, closeCode } = await collect(streamUrl(fightId), {
      authorization: `Bearer ${fighterAToken}`,
    });
    expect(closeCode).toBe(1000);
    expect(messages.filter((m) => m.type === 'event')).toHaveLength(4);
    expect(Date.now() - started).toBeLessThan(1000); // no pacing
  });

  it('accepts the JWT from the query string (browser clients)', async () => {
    const { messages, closeCode } = await collect(
      `${streamUrl(fightId)}?token=${fighterAToken}`,
    );
    expect(closeCode).toBe(1000);
    expect(messages.filter((m) => m.type === 'event')).toHaveLength(4);
  });

  it('closes non-participants with 4403 (no spectators in MVP)', async () => {
    const { messages, closeCode } = await collect(streamUrl(fightId), {
      authorization: `Bearer ${outsiderToken}`,
    });
    expect(closeCode).toBe(4403);
    expect(messages).toHaveLength(0);
  });

  it('closes unknown fights with 4404', async () => {
    const { closeCode } = await collect(streamUrl(999999), {
      authorization: `Bearer ${fighterAToken}`,
    });
    expect(closeCode).toBe(4404);
  });

  it('rejects requests without a valid JWT', async () => {
    await expect(
      collect(streamUrl(fightId), { authorization: 'Bearer not-a-jwt' }),
    ).rejects.toThrow();
    void fighterAUserId;
    void fighterBUserId;
  });
});
