import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

/** Password hashing (scrypt) and refresh-token handling. Access tokens are
 * JWTs managed by @fastify/jwt in the routes layer. */

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hash] = parts;
  const candidate = scryptSync(password, salt!, 64);
  const expected = Buffer.from(hash!, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export interface RefreshToken {
  token: string;
  hash: string;
}

export function createRefreshToken(): RefreshToken {
  const token = randomBytes(48).toString('base64url');
  return { token, hash: hashRefreshToken(token) };
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
