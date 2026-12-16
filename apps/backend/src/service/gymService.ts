import { randomBytes } from 'node:crypto';
import type { Repo } from './repo.js';
import type { AppConfig } from '../config.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { activityLevel, bonusStatus, GYM_SPECS, type ActivityLevel, type BonusStatus } from '../domain/gym.js';
import { addDays, utcDateOf } from '../domain/fatigue.js';

/**
 * Gyms MVP (vision 1.4): creation for soft currency (ledger-based),
 * invite-based joining, activity-driven bonus (cap +10%, >=70% active), spec.
 * Numbers never leave the server — activity/bonus are qualitative.
 */

const ROLE_MEMBER = 1;
const ROLE_OWNER = 3;
const LEDGER_REASON_GYM_FEE = 3;

export interface GymCreated {
  gymId: number;
  name: string;
  spec: string | null;
}

export async function createGym(
  repo: Repo,
  cfg: AppConfig,
  userId: number,
  input: { name: string; spec?: string | null },
): Promise<GymCreated> {
  if (typeof input.name !== 'string' || input.name.trim().length < 3 || input.name.trim().length > 40) {
    throw badRequest('invalid_name', 'Gym name must be 3-40 characters');
  }
  const name = input.name.trim();
  let spec: number | null = null;
  if (input.spec) {
    const entry = Object.entries(GYM_SPECS).find(([key]) => key === input.spec);
    if (!entry) throw badRequest('invalid_spec', 'spec must be boxing, wrestling, grappling or ofp');
    spec = entry[1].id;
  }
  return repo.transaction(async (tx) => {
    const player = await tx.findPlayerByUserId(userId);
    if (!player) throw notFound('no_character', 'Create a character first');
    if (await tx.findMembership(player.id)) {
      throw conflict('already_in_gym', 'Leave your current gym first');
    }
    if (await tx.gymNameExists(name)) {
      throw conflict('name_taken', 'This gym name is already taken');
    }
    // Ledger is the source of truth; the wallet is a cache of it.
    const wallet = await tx.getWallet(player.id);
    if (wallet.soft_currency < cfg.gymFeeSoft) {
      throw conflict('insufficient_funds', 'Not enough soft currency for a gym');
    }
    await tx.applyLedgerChange(player.id, 1, -cfg.gymFeeSoft, LEDGER_REASON_GYM_FEE);
    const gymId = await tx.insertGym({ name, owner_id: player.id, spec });
    await tx.insertGymMember(gymId, player.id, ROLE_OWNER);
    await tx.setPlayerGym(player.id, gymId);
    return { gymId, name, spec: input.spec ?? null };
  });
}

export async function createInvite(repo: Repo, userId: number, gymId: number): Promise<{ code: string }> {
  return repo.transaction(async (tx) => {
    const player = await tx.findPlayerByUserId(userId);
    if (!player) throw notFound('no_character', 'Create a character first');
    const membership = await tx.findMembership(player.id);
    if (!membership || membership.gym_id !== gymId) {
      throw forbidden('not_a_member', 'Only gym members can create invites');
    }
    const code = randomBytes(6).toString('base64url');
    await tx.insertGymInvite(gymId, code, player.id);
    return { code };
  });
}

export async function joinGym(repo: Repo, userId: number, gymId: number, code: string): Promise<void> {
  if (!code || typeof code !== 'string') {
    throw badRequest('invalid_invite', 'invite code is required');
  }
  return repo.transaction(async (tx) => {
    const player = await tx.findPlayerByUserId(userId);
    if (!player) throw notFound('no_character', 'Create a character first');
    if (await tx.findMembership(player.id)) {
      throw conflict('already_in_gym', 'Leave your current gym first');
    }
    const invite = await tx.findInviteByCode(code);
    if (!invite || invite.gym_id !== gymId) {
      throw badRequest('invalid_invite', 'Unknown invite code');
    }
    if (invite.used_by !== null) {
      throw conflict('invite_used', 'This invite has already been used');
    }
    await tx.insertGymMember(gymId, player.id, ROLE_MEMBER);
    await tx.setPlayerGym(player.id, gymId);
    await tx.markInviteUsed(code, player.id);
  });
}

export async function leaveGym(repo: Repo, userId: number, gymId: number): Promise<void> {
  return repo.transaction(async (tx) => {
    const player = await tx.findPlayerByUserId(userId);
    if (!player) throw notFound('no_character', 'Create a character first');
    const membership = await tx.findMembership(player.id);
    if (!membership || membership.gym_id !== gymId) {
      throw notFound('not_a_member', 'You are not in this gym');
    }
    const gym = await tx.findGymById(gymId);
    if (gym && gym.owner_id === player.id) {
      const members = await tx.listGymMembers(gymId);
      const others = members.filter((m) => m.player_id !== player.id);
      if (others.length > 0) {
        throw conflict('owner_cannot_leave', 'Hand the gym over or remove members first');
      }
      await tx.removeGymMember(player.id);
      await tx.setPlayerGym(player.id, null);
      return;
    }
    await tx.removeGymMember(player.id);
    await tx.setPlayerGym(player.id, null);
  });
}

export interface GymView {
  id: number;
  name: string;
  spec: string | null;
  /** Roster with player ids — the client uses them to pick sparring partners. */
  members: { player_id: number; name: string; role: 'owner' | 'coach' | 'member' }[];
  activity: ActivityLevel;
  bonus: BonusStatus;
  your_role: 'owner' | 'coach' | 'member' | null;
  /** Latest unused invite code, owner-only, read without side effects. */
  invite_code?: string;
}

function specKeyOf(specId: number | null): string | null {
  if (specId === null) return null;
  const entry = Object.entries(GYM_SPECS).find(([, v]) => v.id === specId);
  return entry ? entry[0] : null;
}

function roleKeyOf(role: number): 'owner' | 'coach' | 'member' {
  if (role === 3) return 'owner';
  if (role === 2) return 'coach';
  return 'member';
}

export async function getGym(repo: Repo, userId: number, gymId: number): Promise<GymView> {
  const gym = await repo.findGymById(gymId);
  if (!gym) throw notFound('gym_not_found', 'Unknown gym');
  const today = utcDateOf(new Date());
  const members = await repo.listGymMembers(gymId);
  const memberCount = members.length;
  const acted = await repo.countMembersActedSince(gymId, addDays(today, -1));
  const activityRatio = memberCount > 0 ? acted / memberCount : 0;
  const me = await repo.findPlayerByUserId(userId);
  const myMembership = me ? await repo.findMembership(me.id) : null;
  const isOwner =
    myMembership !== null && myMembership.gym_id === gymId && myMembership.role === ROLE_OWNER;
  // Pure read of the current code; POST /invites stays the regenerator.
  const activeInvite = isOwner ? await repo.findActiveInviteCode(gymId) : null;
  return {
    id: gym.id,
    name: gym.name,
    spec: specKeyOf(gym.spec),
    members: members.map((m) => ({ player_id: m.player_id, name: m.name, role: roleKeyOf(m.role) })),
    activity: activityLevel(activityRatio),
    bonus: bonusStatus(activityRatio, gym.spec),
    your_role: myMembership && myMembership.gym_id === gymId ? roleKeyOf(myMembership.role) : null,
    ...(activeInvite !== null ? { invite_code: activeInvite } : {}),
  };
}

/** Resolve an invite code to its gym (pre-join preview for the client). */
export async function resolveInvite(
  repo: Repo,
  code: string,
): Promise<{ gym_id: number; name: string }> {
  const invite = await repo.findInviteByCode(code);
  if (!invite) throw notFound('unknown_code', 'Unknown invite code');
  const gym = await repo.findGymById(invite.gym_id);
  if (!gym) throw notFound('unknown_code', 'Unknown invite code');
  return { gym_id: gym.id, name: gym.name };
}

export interface GymLeaderboardRow {
  id: number;
  name: string;
  members: number;
  activity: ActivityLevel;
  bonus: BonusStatus;
}

export async function gymLeaderboard(repo: Repo): Promise<GymLeaderboardRow[]> {
  const today = utcDateOf(new Date());
  const since = addDays(today, -1);
  const gyms = await repo.listGyms();
  const rows: (GymLeaderboardRow & { ratio: number })[] = [];
  for (const gym of gyms) {
    const memberCount = await repo.countGymMembers(gym.id);
    const acted = await repo.countMembersActedSince(gym.id, since);
    const ratio = memberCount > 0 ? acted / memberCount : 0;
    rows.push({
      id: gym.id,
      name: gym.name,
      members: memberCount,
      activity: activityLevel(ratio),
      bonus: bonusStatus(ratio, gym.spec),
      ratio,
    });
  }
  rows.sort((a, b) => b.ratio - a.ratio || b.members - a.members);
  return rows.map(({ ratio: _ratio, ...rest }) => rest);
}
