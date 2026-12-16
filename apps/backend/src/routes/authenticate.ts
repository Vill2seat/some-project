import type { FastifyReply, FastifyRequest } from 'fastify';
import { unauthorized } from '../service/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    userId: number;
  }
}

/**
 * Authentication preHandler: verifies the bearer JWT and attaches
 * request.userId. Routes that need a character call services which resolve
 * the player themselves.
 */
export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  try {
    await request.jwtVerify();
  } catch {
    throw unauthorized();
  }
  const sub = (request.user as { sub?: string }).sub;
  const userId = Number(sub);
  if (!sub || !Number.isInteger(userId)) throw unauthorized('Invalid token subject');
  request.userId = userId;
}
