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
  cursor: number;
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

    const state: ClientState = {
      socket: ws,
      cursor: 0,
      timer: null,
      closed: false,
    };

    const stop = (): void => {
      state.closed = true;
      if (state.timer) clearTimeout(state.timer);
    };
    ws.on('close', stop);
    ws.on('error', stop);
    ws.send(JSON.stringify({ type: 'meta', fight_id: fightId, events_total: events.length }));

    const step = (): void => {
      if (state.closed || state.cursor >= events.length) {
        if (!state.closed) ws.send(JSON.stringify({ type: 'end' }));
        ws.close(1000, 'replay finished');
        return;
      }
      const event = events[state.cursor]!;
      ws.send(JSON.stringify({ type: 'event', index: state.cursor, event }));
      state.cursor += 1;
      const next = events[state.cursor];
      // Unified pace: the same gap between events for every connected
      // participant, regardless of join time.
      const gap = next && event.timestamp_ms !== undefined && next.timestamp_ms !== undefined
        ? Math.max(0, next.timestamp_ms - event.timestamp_ms)
        : 100;
      state.timer = setTimeout(step, Math.round(gap * pace));
    };
    step();
  }

  return wss;
}
