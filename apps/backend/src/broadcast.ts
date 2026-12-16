import { WebSocketServer, type WebSocket } from 'ws';
import type { FastifyInstance } from 'fastify';
import type { Repo } from './service/repo.js';
import type { Storage } from './service/storage.js';

/**
 * Fight broadcast (docs/roadmap.md stage 2): a WSS server that replays a
 * finished fight's event log to both participants at a unified pace derived
 * from the event timestamps (engine tick). Connection requires a JWT; in the
 * MVP only the two fighters may subscribe (no spectator mode). The log
 * itself is already in storage — broadcasting is a paced read, not a live
 * simulation.
 */

export interface BroadcastOptions {
  repo: Repo;
  storage: Storage;
  /** Pace multiplier for tests (1 = real-time gap between events). */
  pace?: number;
}

interface ClientState {
  socket: WebSocket;
  timer: NodeJS.Timeout | null;
  closed: boolean;
}

export function attachBroadcast(
  server: FastifyInstance,
  options: BroadcastOptions,
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  const pace = options.pace ?? 1;

  server.server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const match = /^\/v1\/fights\/(\d+)\/stream$/.exec(url.pathname);
    if (!match) {
      socket.destroy();
      return;
    }
    // JWT via Authorization header or ?token= (browsers cannot set custom
    // headers on WebSocket connects).
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length)
      : url.searchParams.get('token');
    let userId: number;
    if (token) {
      try {
        // server.jwt is resolved lazily: the @fastify/jwt decoration only
        // exists after the plugin has loaded (attach may happen earlier).
        const payload = server.jwt.verify(token) as { sub?: string };
        userId = Number(payload.sub);
      } catch {
        userId = Number.NaN;
      }
    } else {
      userId = Number.NaN;
    }
    if (!Number.isInteger(userId)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      void startBroadcast(ws, Number(match[1]), userId);
    });
  });

  async function startBroadcast(ws: WebSocket, fightId: number, userId: number): Promise<void> {
    const fight = await options.repo.findFightById(fightId);
    if (!fight) {
      ws.close(4404, 'fight not found');
      return;
    }
    // Only the two participants (MVP: no spectators). The fight stores
    // player ids while the JWT identifies a user, so map through players
    // (bots have no user and can never connect).
    const [fighterA, fighterB] = await Promise.all([
      options.repo.findPlayerById(fight.fighter_a),
      options.repo.findPlayerById(fight.fighter_b),
    ]);
    const allowed = [fighterA?.user_id, fighterB?.user_id];
    if (!allowed.includes(userId)) {
      ws.close(4403, 'only participants may watch');
      return;
    }
    if (!fight.events_url) {
      ws.close(4404, 'log not available');
      return;
    }
    let events: { timestamp_ms?: number }[] = [];
    try {
      events = JSON.parse(await options.storage.get(fight.events_url)) as typeof events;
    } catch {
      ws.close(4500, 'log read failed');
      return;
    }

    // Unified timeline: event i is due at simulated_at + timestamp_ms * pace,
    // the same wall-clock moment for every client. A client joining late
    // fast-forwards to the position corresponding to the elapsed time; one
    // joining after the fight ended gets the whole log at once.
    const startMs = fight.simulated_at !== null ? fight.simulated_at.getTime() : 0;
    const sendAt = (ts: number): number => startMs + ts * pace;
    const lastTs = events.length > 0 ? (events[events.length - 1]!.timestamp_ms ?? 0) : 0;

    const state: ClientState = {
      socket: ws,
      timer: null,
      closed: false,
    };

    const stop = (): void => {
      state.closed = true;
      if (state.timer) clearTimeout(state.timer);
    };
    ws.on('close', stop);
    ws.on('error', stop);

    if (Date.now() >= sendAt(lastTs) && events.length > 0) {
      // Late after the end: dump the full log immediately.
      ws.send(JSON.stringify({ type: 'meta', fight_id: fightId, events_total: events.length, cursor: 0 }));
      for (let i = 0; i < events.length; i++) {
        ws.send(JSON.stringify({ type: 'event', index: i, event: events[i] }));
      }
      ws.send(JSON.stringify({ type: 'end' }));
      ws.close(1000, 'replay finished');
      return;
    }

    // Mid-fight join: skip everything that is already in the past. A small
    // grace window keeps event 0 deliverable for a client connecting right
    // at the anchor (scheduling jitter must not swallow the first event).
    const joinSlack = 100;
    let cursor = events.findIndex((e) => sendAt(e.timestamp_ms ?? 0) > Date.now() - joinSlack);
    if (cursor < 0) cursor = events.length;

    ws.send(JSON.stringify({ type: 'meta', fight_id: fightId, events_total: events.length, cursor }));

    const step = (): void => {
      if (state.closed) return;
      if (cursor >= events.length) {
        ws.send(JSON.stringify({ type: 'end' }));
        ws.close(1000, 'replay finished');
        return;
      }
      ws.send(JSON.stringify({ type: 'event', index: cursor, event: events[cursor] }));
      cursor += 1;
      const next = events[cursor];
      // Absolute schedule: the delay to the next event's unified wall-clock
      // moment (a past-due event goes out immediately).
      const delay = next ? Math.max(0, sendAt(next.timestamp_ms ?? 0) - Date.now()) : 50;
      state.timer = setTimeout(step, delay);
    };
    step();
  }

  return wss;
}
