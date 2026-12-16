import Fastify, { type FastifyInstance } from 'fastify';
import fastifyJwt from '@fastify/jwt';
import fastifyCors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Repo } from './service/repo.js';
import type { AppConfig } from './config.js';
import type { Storage } from './service/storage.js';
import type { RedisLike } from './service/schedulerService.js';
import { ApiError } from './service/errors.js';
import { authRoutes } from './routes/auth.js';
import { gameRoutes } from './routes/game.js';
import { seasonRoutes } from './routes/season.js';

export interface BuildServerOptions {
  repo: Repo;
  config: AppConfig;
  /** Fight event log storage; defaults to a local-FS instance. */
  storage?: Storage;
  /** Redis client for the scheduler lock (tests may omit it). */
  redis?: RedisLike | null;
  /** Disable the global rate limiter (tests with many rapid requests). */
  disableRateLimit?: boolean;
  logger?: boolean;
}

/**
 * Application factory. Fastify plugin wiring + error rendering only —
 * all rules live in services/domain. Stats, potential, fatigue and form are
 * never serialized here (services return safe DTOs).
 */
export function buildServer(options: BuildServerOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  app.register(fastifyJwt, { secret: options.config.jwtSecret });

  // The mobile client talks to the API directly, so CORS headers are needed
  // for browser-based development against a locally running backend.
  void app.register(fastifyCors, { origin: options.config.corsOrigin });

  if (!options.disableRateLimit) {
    void app.register(rateLimit, {
      global: true,
      max: options.config.rateLimitMaxPerMinute,
      timeWindow: '1 minute',
    });
  }

  app.get('/health', async () => ({ status: 'ok' }));

  void app.register(authRoutes, { repo: options.repo, config: options.config });
  void app.register(gameRoutes, {
    repo: options.repo,
    config: options.config,
    storage: options.storage,
  });
  void app.register(seasonRoutes, {
    repo: options.repo,
    config: options.config,
    storage: options.storage,
    redis: options.redis ?? null,
  });

  app.setErrorHandler((error: unknown, _request, reply) => {
    if (error instanceof ApiError) {
      void reply.code(error.statusCode).send({
        error: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      });
      return;
    }
    if ((error as { validation?: unknown }).validation !== undefined) {
      void reply.code(400).send({
        error: 'invalid_request',
        message: (error as { message?: string }).message ?? 'Validation failed',
      });
      return;
    }
    // Plugin errors (e.g. @fastify/rate-limit 429) carry a statusCode but
    // are not ApiError: honor the status, keep the message generic so no
    // internals leak into the response.
    const status = (error as { statusCode?: number }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      void reply.code(status).send({
        error: status === 429 ? 'rate_limited' : 'request_rejected',
        message:
          status === 429
            ? 'Too many requests, slow down'
            : 'Request rejected',
      });
      return;
    }
    // Server-side log only; never leaks into API responses.
    console.error(error);
    void reply.code(500).send({ error: 'internal', message: 'Internal server error' });
  });

  return app;
}
