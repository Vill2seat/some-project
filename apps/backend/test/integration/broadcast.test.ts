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
      messages.push({ type: (JSON.parse(String(raw)) as { type: string }).type, at: Date.now() });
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

beforeAll(async () => {
  repo = new MemoryRepo();
  storage = new FsStorage(join(tmpdir(), `mma-broadcast-test-${process.pid}-${Date.now()}`));
  app = buildServer({ repo, config: cfg, storage, disableRateLimit: true });
  attachBroadcast(app, { repo, storage, pace: 1 });
  await app.listen({ port: PORT, host: '127.0.0.1' });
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
  it('replays the log to a participant at the pace of event timestamps', async () => {
    const { messages, closeCode } = await collect(streamUrl(fightId), {
      authorization: `Bearer ${fighterAToken}`,
    });

    expect(closeCode).toBe(1000);
    expect(messages[0]!.type).toBe('meta');
    expect(messages[messages.length - 1]!.type).toBe('end');
    const events = messages.filter((m) => m.type === 'event');
    expect(events).toHaveLength(4);

    // Every gap between consecutive events honours its scheduled duration
    // (lower bound minus small scheduler slack) and is not flushed at once.
    const gaps = [40, 70, 70];
    for (let i = 0; i < gaps.length; i++) {
      const observed = events[i + 1]!.at - events[i]!.at;
      expect(observed).toBeGreaterThanOrEqual(gaps[i]! - 15);
      expect(observed).toBeLessThan(gaps[i]! + 1000);
    }
  });

  it('gives the second participant the same unified replay', async () => {
    const { messages, closeCode } = await collect(streamUrl(fightId), {
      authorization: `Bearer ${fighterBToken}`,
    });
    expect(closeCode).toBe(1000);
    expect(messages.filter((m) => m.type === 'event')).toHaveLength(4);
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
