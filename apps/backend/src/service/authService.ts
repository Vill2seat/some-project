import type { Repo } from './repo.js';
import type { AppConfig } from '../config.js';
import { badRequest, conflict, unauthorized } from './errors.js';
import { createRefreshToken, hashPassword, hashRefreshToken, verifyPassword } from '../auth/tokens.js';

/**
 * Authentication: device_id + email registration, sessions with refresh
 * tokens. Access tokens (JWT) are issued by the routes layer.
 */

export interface AuthInput {
  email?: string;
  password?: string;
  device_id: string;
  platform?: number;
}

export interface AuthResult {
  userId: number;
  refreshToken: string;
}

function validateAuthInput(input: AuthInput): void {
  if (!input.device_id || typeof input.device_id !== 'string' || input.device_id.length > 200) {
    throw badRequest('invalid_device_id', 'device_id is required');
  }
  if (input.email !== undefined || input.password !== undefined) {
    if (!input.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
      throw badRequest('invalid_email', 'Valid email is required');
    }
    if (!input.password || input.password.length < 8) {
      throw badRequest('weak_password', 'Password must be at least 8 characters');
    }
  }
}

async function openSession(repo: Repo, cfg: AppConfig, userId: number): Promise<string> {
  const { token, hash } = createRefreshToken();
  const expiresAt = new Date(Date.now() + cfg.refreshTokenTtlDays * 86_400_000);
  await repo.insertSession(userId, hash, expiresAt);
  return token;
}

/** Register: email+password account, or anonymous account bound to device_id. */
export async function register(repo: Repo, cfg: AppConfig, input: AuthInput): Promise<AuthResult> {
  validateAuthInput(input);
  const email = input.email ?? null;
  const passwordHash = input.password ? hashPassword(input.password) : null;
  return repo.transaction(async (tx) => {
    let userId: number;
    try {
      userId = await tx.insertUser(email, passwordHash);
    } catch {
      throw conflict('email_taken', 'This email is already registered');
    }
    await tx.upsertDevice(userId, input.device_id, input.platform ?? null);
    const refreshToken = await openSession(tx, cfg, userId);
    return { userId, refreshToken };
  });
}

export async function login(repo: Repo, cfg: AppConfig, input: AuthInput): Promise<AuthResult> {
  if (!input.email || !input.password) {
    throw badRequest('invalid_credentials', 'Email and password are required');
  }
  return repo.transaction(async (tx) => {
    const user = await tx.findUserByEmail(input.email!);
    if (!user || !verifyPassword(input.password!, user.password_hash)) {
      throw unauthorized('Wrong email or password');
    }
    await tx.upsertDevice(user.id, input.device_id, input.platform ?? null);
    const refreshToken = await openSession(tx, cfg, user.id);
    return { userId: user.id, refreshToken };
  });
}

/** Rotate a refresh token: old session dies, a new pair is issued. */
export async function refreshSession(
  repo: Repo,
  cfg: AppConfig,
  refreshToken: string,
): Promise<AuthResult> {
  if (!refreshToken || typeof refreshToken !== 'string') {
    throw badRequest('invalid_refresh_token', 'refresh_token is required');
  }
  return repo.transaction(async (tx) => {
    const session = await tx.findSessionByRefreshHash(hashRefreshToken(refreshToken));
    if (!session) throw unauthorized('Unknown refresh token');
    if (session.expires_at.getTime() < Date.now()) {
      await tx.deleteSession(session.id);
      throw unauthorized('Refresh token expired');
    }
    await tx.deleteSession(session.id);
    const nextRefresh = await openSession(tx, cfg, session.user_id);
    return { userId: session.user_id, refreshToken: nextRefresh };
  });
}

/**
 * Revoke a session immediately (M6 session hygiene): the refresh token dies
 * and can never be rotated again. Unknown or already-revoked tokens succeed
 * silently — logout is idempotent.
 */
export async function logout(repo: Repo, refreshToken: string): Promise<void> {
  if (!refreshToken || typeof refreshToken !== 'string') {
    throw badRequest('invalid_refresh_token', 'refresh_token is required');
  }
  const session = await repo.findSessionByRefreshHash(hashRefreshToken(refreshToken));
  if (session) {
    await repo.deleteSession(session.id);
  }
}
