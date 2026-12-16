import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Repo } from '../service/repo.js';
import type { AppConfig } from '../config.js';
import type { Storage } from '../service/storage.js';
import type { RedisLike, SchedulerDeps } from '../service/schedulerService.js';
import { adminForcePhase } from '../service/schedulerService.js';
import {
  registerForTournament,
  setTournamentTactics,
  tournamentDetailView,
} from '../service/tournamentService.js';
import { authenticate } from './authenticate.js';
import { badRequest, forbidden, notFound, serviceUnavailable } from '../service/errors.js';

/**
 * Constant-time admin key check. Both sides are reduced to SHA-256 digests
 * so timingSafeEqual always gets equal-length buffers; a wrong-length guess
 * is denied the same way as any other wrong key (no length oracle).
 */
function adminKeyMatches(presented: string, expected: string): boolean {
  const digest = (value: string): Buffer =>
    createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(presented), digest(expected));
}

/**
 * Season surface: tournament info/registration/tactics, finished-fight
 * view, in-app notifications and the admin force-phase endpoint. Player
 * stats, form, fatigue and ratings never appear in any response here.
 */

export interface SeasonDeps {
  repo: Repo;
  config: AppConfig;
  storage?: Storage;
  redis?: RedisLike | null;
}

export async function seasonRoutes(app: FastifyInstance, deps: SeasonDeps): Promise<void> {
  app.addHook('onRoute', (routeOptions) => {
    if (routeOptions.url?.startsWith('/v1/tournament') || routeOptions.url?.startsWith('/v1/notifications')) {
      routeOptions.preHandler = [authenticate];
    }
  });

  app.get('/v1/tournament', async (request) => {
    // Full tournament-screen view: window dates, registration status,
    // tactics and the bracket. No stats, ratings, fatigue or form.
    return tournamentDetailView(deps.repo, request.userId, new Date());
  });

  app.post('/v1/tournament/register', async (request) => {
    const body = (request.body ?? {}) as { tactics?: unknown };
    const res = await registerForTournament(deps.repo, request.userId, new Date(), body.tactics);
    return res;
  });

  app.put('/v1/tournament/tactics', async (request, reply) => {
    const body = (request.body ?? {}) as { tactics?: unknown };
    if (!body.tactics || typeof body.tactics !== 'object') {
      throw badRequest('invalid_tactics', 'tactics object is required');
    }
    await setTournamentTactics(deps.repo, request.userId, new Date(), body.tactics);
    return reply.code(200).send({ ok: true });
  });

  // ---- finished fights (public result only, no server-side numbers) ----

  app.get('/v1/fights/:id', async (request) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id)) throw badRequest('invalid_fight', 'Fight id must be a number');
    const fight = await deps.repo.findFightById(id);
    if (!fight) throw notFound('no_fight', 'Fight not found');
    const a = await deps.repo.findPlayerById(fight.fighter_a);
    const b = await deps.repo.findPlayerById(fight.fighter_b);
    const result = (fight.result ?? {}) as Record<string, unknown>;
    return {
      id: fight.id,
      fighter_a: { id: fight.fighter_a, name: a?.name ?? null },
      fighter_b: { id: fight.fighter_b, name: b?.name ?? null },
      // Engine verdict + public fight statistics; stats_snapshot stays server-only.
      result,
      events_url: fight.events_url,
      simulated_at: fight.simulated_at?.toISOString() ?? null,
    };
  });

  /** Fight event log for the broadcast client (participants only in MVP). */
  app.get('/v1/fights/:id/log', async (request) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id)) throw badRequest('invalid_fight', 'Fight id must be a number');
    const fight = await deps.repo.findFightById(id);
    if (!fight) throw notFound('no_fight', 'Fight not found');
    if (!fight.events_url) throw notFound('no_log', 'Fight log is not available');
    const storage = deps.storage;
    if (!storage) throw serviceUnavailable('storage_unavailable', 'Storage is not configured');
    const events = JSON.parse(await storage.get(fight.events_url)) as unknown;
    return { fight_id: fight.id, events };
  });

  // ---- notifications (functional only) ----

  app.get('/v1/notifications', async (request) => {
    const unread = await deps.repo.countUnreadNotifications(request.userId);
    const rows = await deps.repo.listNotifications(request.userId, 50);
    return {
      unread,
      notifications: rows.map((n) => ({
        id: n.id,
        type: n.type,
        payload: n.payload,
        read: n.read_at !== null,
        created_at: n.created_at.toISOString(),
      })),
    };
  });

  app.post('/v1/notifications/read', async (request, reply) => {
    await deps.repo.markNotificationsRead(request.userId);
    return reply.code(204).send();
  });

  // ---- admin force-phase (admin key from env) ----

  app.post('/v1/admin/scheduler', async (request, reply) => {
    const key = request.headers['x-admin-key'];
    if (!deps.config.adminKey) {
      throw serviceUnavailable('admin_disabled', 'ADMIN_KEY is not configured');
    }
    if (typeof key !== 'string' || !adminKeyMatches(key, deps.config.adminKey)) {
      throw forbidden('invalid_admin_key', 'Admin key required');
    }
    const body = (request.body ?? {}) as { action?: string };
    const action = body.action;
    if (action !== 'tick' && action !== 'close_registration' && action !== 'run_round' && action !== 'finish') {
      throw badRequest('invalid_action', 'action must be tick | close_registration | run_round | finish');
    }
    const schedulerDeps: SchedulerDeps = {
      repo: deps.repo,
      config: deps.config,
      storage: deps.storage!,
      redis: deps.redis ?? null,
    };
    const result = await adminForcePhase(schedulerDeps, new Date(), action);
    return reply.code(200).send(result);
  });
}
