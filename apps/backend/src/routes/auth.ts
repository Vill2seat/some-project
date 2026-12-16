import type { FastifyInstance } from 'fastify';
import type { Repo } from '../service/repo.js';
import type { AppConfig } from '../config.js';
import { login, logout, refreshSession, register, type AuthInput } from '../service/authService.js';
import { badRequest } from '../service/errors.js';

export interface AuthDeps {
  repo: Repo;
  config: AppConfig;
}

export interface AuthTokenResult {
  accessToken: string;
  refreshToken: string;
}

/** Access-token signing is centralized here (JWT sub = user id). */
export function signAccessToken(app: FastifyInstance, config: AppConfig, userId: number): string {
  return app.jwt.sign({ sub: String(userId) }, { expiresIn: config.accessTokenTtlSeconds });
}

export async function authRoutes(app: FastifyInstance, deps: AuthDeps): Promise<void> {
  // Auth endpoints are the brute-force surface: each gets a much tighter
  // per-IP budget than the game routes (technical shield, not a gameplay
  // rule). Ignored when the rate-limit plugin is not registered (tests).
  const authLimit = {
    config: {
      rateLimit: { max: deps.config.authRateLimitMaxPerMinute, timeWindow: '1 minute' },
    },
  };
  app.post('/v1/auth/register', authLimit, async (request, reply) => {
    const body = (request.body ?? {}) as AuthInput;
    const result = await register(deps.repo, deps.config, body);
    const payload: AuthTokenResult = {
      accessToken: signAccessToken(app, deps.config, result.userId),
      refreshToken: result.refreshToken,
    };
    return reply.code(201).send(payload);
  });

  app.post('/v1/auth/login', authLimit, async (request, reply) => {
    const body = (request.body ?? {}) as AuthInput;
    const result = await login(deps.repo, deps.config, body);
    const payload: AuthTokenResult = {
      accessToken: signAccessToken(app, deps.config, result.userId),
      refreshToken: result.refreshToken,
    };
    return reply.code(200).send(payload);
  });

  app.post('/v1/auth/refresh', authLimit, async (request, reply) => {
    const body = (request.body ?? {}) as { refresh_token?: string };
    if (!body.refresh_token) {
      throw badRequest('invalid_refresh_token', 'refresh_token is required');
    }
    const result = await refreshSession(deps.repo, deps.config, body.refresh_token);
    const payload: AuthTokenResult = {
      accessToken: signAccessToken(app, deps.config, result.userId),
      refreshToken: result.refreshToken,
    };
    return reply.code(200).send(payload);
  });

  app.post('/v1/auth/logout', authLimit, async (request, reply) => {
    const body = (request.body ?? {}) as { refresh_token?: string };
    if (!body.refresh_token) {
      throw badRequest('invalid_refresh_token', 'refresh_token is required');
    }
    await logout(deps.repo, body.refresh_token);
    return reply.code(204).send();
  });
}
