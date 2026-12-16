import type { FastifyInstance } from 'fastify';
import type { Repo } from '../service/repo.js';
import type { AppConfig } from '../config.js';
import type { Storage } from '../service/storage.js';
import { authenticate } from './authenticate.js';
import { createCharacter, type CreateCharacterInput } from '../service/playerService.js';
import { getMe, eloLeaderboard, winsLeaderboard, championsLeaderboard } from '../service/meService.js';
import { executeDailyAction } from '../service/dailyActionService.js';
import {
  createGym,
  createInvite,
  getGym,
  gymLeaderboard,
  joinGym,
  leaveGym,
  resolveInvite,
} from '../service/gymService.js';
import { statLabel } from '../domain/feedback.js';
import { badRequest } from '../service/errors.js';
import { trainingCategory, intensityLabel } from '../domain/trainingsCatalog.js';
import type { StatKey } from '../domain/stats.js';

export interface Deps {
  repo: Repo;
  config: AppConfig;
  storage?: Storage;
}

function idempotencyKeyOf(request: { headers: Record<string, unknown> }): string | undefined {
  const value = request.headers['idempotency-key'];
  return typeof value === 'string' ? value : undefined;
}

export async function gameRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.addHook('onRoute', (routeOptions) => {
    if (routeOptions.url?.startsWith('/v1/') && routeOptions.method !== 'OPTIONS') {
      routeOptions.preHandler = [authenticate];
    }
  });

  app.get('/v1/me', async (request) => {
    return getMe(deps.repo, request.userId);
  });

  app.post('/v1/players', async (request, reply) => {
    const body = (request.body ?? {}) as CreateCharacterInput;
    // Idempotent retry (same Idempotency-Key) of a completed creation
    // replays the stored response; a different key falls through and
    // fails with the normal conflict.
    const idemKey = idempotencyKeyOf(request);
    const existingId = idemKey
      ? (await deps.repo.findPlayerByUserId(request.userId))?.id
      : undefined;
    if (existingId !== undefined && idemKey) {
      const stored = await deps.repo.findIdempotentResponse(existingId, 'POST /v1/players', idemKey);
      if (stored) {
        return reply.code(stored.status_code).send(stored.response);
      }
    }
    const result = await createCharacter(deps.repo, deps.config, request.userId, body);
    const responseBody = {
      player: {
        id: result.playerId,
        name: result.name,
        style: result.style,
        background: result.background,
        traits: result.traits,
        weight_class: result.weightClass,
        mmr: 1000,
      },
    };
    if (idemKey) {
      await deps.repo.saveIdempotentResponse(
        result.playerId,
        'POST /v1/players',
        idemKey,
        201,
        responseBody,
      );
    }
    return reply.code(201).send(responseBody);
  });

  app.get('/v1/trainings', async () => {
    const trainings = await deps.repo.listTrainings();
    return {
      trainings: trainings
        .filter((t) => t.enabled)
        .map((t) => {
          const effects = Object.entries(t.effects) as [StatKey, number][];
          const focus = [...effects].sort((a, b) => b[1] - a[1]);
          return {
            id: t.id,
            name: t.name,
            intensity: intensityLabel(t.intensity),
            category: trainingCategory(t.effects as Record<string, number> as never),
            focus: focus.map(([stat]) => ({
              ru: statLabel(stat, 'ru'),
              en: statLabel(stat, 'en'),
            })),
          };
        }),
    };
  });

  app.post('/v1/daily-action', async (request) => {
    return executeDailyAction(deps.repo, deps.config, request.userId, {
      endpoint: 'POST /v1/daily-action',
      idempotencyKey: idempotencyKeyOf(request),
      kind: 'training',
      input: (request.body ?? {}) as { training_id: number; place: 'home' | 'gym' },
    });
  });

  app.post('/v1/daily-action/sparring', async (request) => {
    return executeDailyAction(deps.repo, deps.config, request.userId, {
      endpoint: 'POST /v1/daily-action/sparring',
      idempotencyKey: idempotencyKeyOf(request),
      kind: 'sparring',
      input: (request.body ?? {}) as { training_id: number; partner_player_id?: number },
    });
  });

  app.post('/v1/gyms', async (request, reply) => {
    const body = (request.body ?? {}) as { name: string; spec?: string | null };
    const result = await createGym(deps.repo, deps.config, request.userId, body);
    return reply.code(201).send({ gym: result });
  });

  app.post('/v1/gyms/:id/invites', async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await createInvite(deps.repo, request.userId, Number(id));
    return reply.code(201).send(result);
  });

  // Invite-code resolution for the join screen (any authenticated user).
  app.get('/v1/gyms/by-code/:code', async (request) => {
    const { code } = request.params as { code: string };
    return resolveInvite(deps.repo, code);
  });

  app.post('/v1/gyms/:id/join', async (request) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { invite_code?: string };
    await joinGym(deps.repo, request.userId, Number(id), body.invite_code ?? '');
    return { joined: true };
  });

  app.post('/v1/gyms/:id/leave', async (request) => {
    const { id } = request.params as { id: string };
    await leaveGym(deps.repo, request.userId, Number(id));
    return { left: true };
  });

  app.get('/v1/gyms/:id', async (request) => {
    const { id } = request.params as { id: string };
    return getGym(deps.repo, request.userId, Number(id));
  });

  app.get('/v1/gyms/leaderboard', async () => {
    return { gyms: await gymLeaderboard(deps.repo) };
  });

  app.get('/v1/leaderboards', async (request) => {
    const query = (request.query ?? {}) as { type?: string };
    const type = query.type ?? 'elo';
    if (type === 'elo') {
      return { type, rows: await eloLeaderboard(deps.repo) };
    }
    if (type === 'wins') {
      // Career wins in implemented tournament bouts (public results).
      return { type, rows: await winsLeaderboard(deps.repo) };
    }
    if (type === 'champions') {
      // Hall of fame from championships (season, defense counter).
      return { type, rows: await championsLeaderboard(deps.repo) };
    }
    throw badRequest('invalid_type', 'type must be elo | wins | champions');
  });
}
