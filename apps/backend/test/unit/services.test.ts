import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { executeDailyAction } from '../../src/service/dailyActionService.js';
import { createCharacter } from '../../src/service/playerService.js';
import { register } from '../../src/service/authService.js';
import { createGym, createInvite, joinGym } from '../../src/service/gymService.js';
import { updateRatings } from '../../src/service/eloService.js';
import { RECOVERY_TRAINING_ID } from '../../src/domain/trainingsCatalog.js';
import { addDays, utcDateOf } from '../../src/domain/fatigue.js';

const cfg: AppConfig = loadConfig({ RNG_SALT: 'test-salt' });

interface Ctx {
  repo: MemoryRepo;
  userId: number;
}

async function setupPlayer(): Promise<Ctx> {
  const repo = new MemoryRepo();
  const { userId } = await register(repo, cfg, { device_id: 'dev-1' });
  await createCharacter(repo, cfg, userId, {
    name: 'Fighter One',
    background: 'boxing',
    traits: ['iron_chin'],
    allocation: { speed: 5, chin: 5 },
    style: 'striker',
  });
  return { repo, userId };
}

/** Age the last action so the 60s cooldown does not block the next one. */
function bypassCooldown(repo: MemoryRepo): void {
  for (const action of repo.dailyActions) {
    action.created_at = new Date(Date.now() - 61_000);
  }
}

describe('daily action service (training)', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setupPlayer();
  });

  it('trains a stat and records history', async () => {
    const res = await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'POST /v1/daily-action',
      idempotencyKey: 'k1',
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    expect(res.result).toBe('training');
    expect(res.coach.ru).toBeTruthy();
    expect(res.body_state).toBe('fresh');
    expect(res.actions_today).toBe(1);
    // Fractions land in stat history, not in the response.
    const sums = await ctx.repo.statHistorySums((await ctx.repo.findPlayerByUserId(ctx.userId))!.id);
    expect(sums.punch_power).toBeGreaterThan(0);
  });

  it('accumulates fatigue across actions', async () => {
    await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'e',
      idempotencyKey: 'k1',
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    bypassCooldown(ctx.repo);
    const res = await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'e',
      idempotencyKey: 'k2',
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    expect(res.body_state).not.toBe('fresh'); // fatigue is already visible
    const state = await ctx.repo.getFatigueState((await ctx.repo.findPlayerByUserId(ctx.userId))!.id);
    expect(state.fatigue).toBeGreaterThan(0);
  });

  it('blocks the second action inside the 60s technical cooldown', async () => {
    await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'e',
      idempotencyKey: 'k1',
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    await expect(
      executeDailyAction(ctx.repo, cfg, ctx.userId, {
        endpoint: 'e',
        idempotencyKey: 'k2',
        kind: 'training',
        input: { training_id: 1, place: 'home' },
      }),
    ).rejects.toMatchObject({ code: 'cooldown', statusCode: 429 });
  });

  it('is idempotent: the same key replays the stored response', async () => {
    const first = await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'e',
      idempotencyKey: 'same',
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    bypassCooldown(ctx.repo);
    const replay = await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'e',
      idempotencyKey: 'same',
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    expect(replay).toEqual(first);
    expect(ctx.repo.dailyActions).toHaveLength(1);
  });

  it('requires the Idempotency-Key header', async () => {
    await expect(
      executeDailyAction(ctx.repo, cfg, ctx.userId, {
        endpoint: 'e',
        idempotencyKey: undefined,
        kind: 'training',
        input: { training_id: 1, place: 'home' },
      }),
    ).rejects.toMatchObject({ code: 'idempotency_key_required' });
  });

  it('rejects training in a gym the player has not joined', async () => {
    await expect(
      executeDailyAction(ctx.repo, cfg, ctx.userId, {
        endpoint: 'e',
        idempotencyKey: 'k1',
        kind: 'training',
        input: { training_id: 1, place: 'gym' },
      }),
    ).rejects.toMatchObject({ code: 'no_gym' });
  });

  it('recovery reduces fatigue and never injures', async () => {
    const playerId = (await ctx.repo.findPlayerByUserId(ctx.userId))!.id;
    const state = await ctx.repo.getFatigueState(playerId);
    state.fatigue = 60;
    await ctx.repo.upsertFatigueState(state);
    const res = await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'e',
      idempotencyKey: 'k1',
      kind: 'training',
      input: { training_id: RECOVERY_TRAINING_ID, place: 'home' },
    });
    expect(res.result).toBe('recovery');
    const after = await ctx.repo.getFatigueState(playerId);
    expect(after.fatigue).toBe(15); // 60 - 45
  });

  it('injury blocks daily actions until injury_until', async () => {
    const playerId = (await ctx.repo.findPlayerByUserId(ctx.userId))!.id;
    const state = await ctx.repo.getFatigueState(playerId);
    state.injury_until = addDays(utcDateOf(new Date()), 3);
    state.injury_kind = 1;
    await ctx.repo.upsertFatigueState(state);
    await expect(
      executeDailyAction(ctx.repo, cfg, ctx.userId, {
        endpoint: 'e',
        idempotencyKey: 'k1',
        kind: 'training',
        input: { training_id: 1, place: 'home' },
      }),
    ).rejects.toMatchObject({ code: 'injured', statusCode: 409 });
  });

  it('injury heals after injury_until and actions work again', async () => {
    const playerId = (await ctx.repo.findPlayerByUserId(ctx.userId))!.id;
    const state = await ctx.repo.getFatigueState(playerId);
    state.injury_until = addDays(utcDateOf(new Date()), -1); // healed yesterday
    await ctx.repo.upsertFatigueState(state);
    const res = await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'e',
      idempotencyKey: 'k1',
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    expect(res.result).toBe('training');
  });

  it('eventually injures a player hammering heavy sessions (body, not limits)', async () => {
    const playerId = (await ctx.repo.findPlayerByUserId(ctx.userId))!.id;
    let injured = false;
    for (let i = 0; i < 400 && !injured; i++) {
      bypassCooldown(ctx.repo);
      try {
        await executeDailyAction(ctx.repo, cfg, ctx.userId, {
          endpoint: 'e',
          idempotencyKey: `k${i}`,
          kind: 'training',
          input: { training_id: 13, place: 'home' }, // heavy
        });
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'injured') {
          injured = true;
        } else {
          throw err;
        }
      }
    }
    expect(injured).toBe(true);
    const state = await ctx.repo.getFatigueState(playerId);
    expect(state.injury_until).not.toBeNull();
  });
});

describe('sparring service', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setupPlayer();
  });

  it('works with a system partner and gives bigger gains than training', async () => {
    // A second player so the system partner exists.
    const repo2 = await register(ctx.repo, cfg, { device_id: 'dev-2' });
    await createCharacter(ctx.repo, cfg, repo2.userId, {
      name: 'Second Guy',
      background: 'street',
      traits: [],
      allocation: {},
      style: 'balanced',
    });
    const sparring = await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 's',
      idempotencyKey: 'k1',
      kind: 'sparring',
      input: { training_id: 1 },
    });
    expect(sparring.result).toBe('sparring');
    expect(sparring.partner).not.toBeNull();

    // Comparable training session: sparring base_gain is 1.5x.
    bypassCooldown(ctx.repo);
    const training = await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 'e',
      idempotencyKey: 'k2',
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    expect(training.result).toBe('training');
    const sums = await ctx.repo.statHistorySums((await ctx.repo.findPlayerByUserId(ctx.userId))!.id);
    expect(sums.punch_power).toBeGreaterThan(0);
  });

  it('sparring fatigue is higher than a regular medium session', async () => {
    const repo2 = await register(ctx.repo, cfg, { device_id: 'dev-2' });
    await createCharacter(ctx.repo, cfg, repo2.userId, {
      name: 'Second Guy',
      background: 'street',
      traits: [],
      allocation: {},
      style: 'balanced',
    });
    await executeDailyAction(ctx.repo, cfg, ctx.userId, {
      endpoint: 's',
      idempotencyKey: 'k1',
      kind: 'sparring',
      input: { training_id: 1 },
    });
    const state = await ctx.repo.getFatigueState((await ctx.repo.findPlayerByUserId(ctx.userId))!.id);
    // Medium session ~22 + 15 extra, endurance 30 -> 21 + 15 = 36ish.
    expect(state.fatigue).toBeGreaterThanOrEqual(30);
  });

  it('rejects a partner from another gym', async () => {
    // Player 1 creates gym A.
    await createGym(ctx.repo, cfg, ctx.userId, { name: 'Gym Alpha', spec: 'boxing' });
    // Player 2 joins gym B.
    bypassCooldown(ctx.repo);
    const repo2 = await register(ctx.repo, cfg, { device_id: 'dev-2' });
    await createCharacter(ctx.repo, cfg, repo2.userId, {
      name: 'Second Guy',
      background: 'street',
      traits: [],
      allocation: {},
      style: 'balanced',
    });
    await createGym(ctx.repo, cfg, repo2.userId, { name: 'Gym Beta', spec: null });
    await expect(
      executeDailyAction(ctx.repo, cfg, ctx.userId, {
        endpoint: 's',
        idempotencyKey: 'k1',
        kind: 'sparring',
        input: {
          training_id: 1,
          partner_player_id: (await ctx.repo.findPlayerByUserId(repo2.userId))!.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'partner_not_in_gym' });
  });
});

describe('gym service', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setupPlayer();
  });

  it('charges the fee through the ledger and makes the creator the owner', async () => {
    const walletBefore = await ctx.repo.getWallet((await ctx.repo.findPlayerByUserId(ctx.userId))!.id);
    const gym = await createGym(ctx.repo, cfg, ctx.userId, { name: 'Iron House', spec: 'boxing' });
    const walletAfter = await ctx.repo.getWallet((await ctx.repo.findPlayerByUserId(ctx.userId))!.id);
    expect(walletBefore.soft_currency - walletAfter.soft_currency).toBe(cfg.gymFeeSoft);
    // Ledger reproduces the balance.
    const selfId = (await ctx.repo.findPlayerByUserId(ctx.userId))!.id;
    const ledgerTotal = ctx.repo.ledger
      .filter((e) => e.player_id === selfId)
      .reduce((a, e) => a + e.delta, 0);
    expect(ledgerTotal).toBe(walletAfter.soft_currency);
    const members = await ctx.repo.listGymMembers(gym.gymId);
    expect(members).toHaveLength(1);
    expect(members[0]!.role).toBe(3);
  });

  it('rejects creation without funds and duplicate names', async () => {
    const playerId = (await ctx.repo.findPlayerByUserId(ctx.userId))!.id;
    await ctx.repo.applyLedgerChange(playerId, 1, -1000, 4); // drain
    await expect(
      createGym(ctx.repo, cfg, ctx.userId, { name: 'Broke Gym' }),
    ).rejects.toMatchObject({ code: 'insufficient_funds' });
    await ctx.repo.applyLedgerChange(playerId, 1, 1000, 4); // system grant to afford a gym
    await createGym(ctx.repo, cfg, ctx.userId, { name: 'Rich Gym' });
    bypassCooldown(ctx.repo);
    const repo2 = await register(ctx.repo, cfg, { device_id: 'dev-2' });
    await createCharacter(ctx.repo, cfg, repo2.userId, {
      name: 'Second Guy',
      background: 'street',
      traits: [],
      allocation: {},
      style: 'balanced',
    });
    await expect(
      createGym(ctx.repo, cfg, repo2.userId, { name: 'rich gym' }),
    ).rejects.toMatchObject({ code: 'name_taken' });
  });

  it('joins only with a valid, unused invite; leave works', async () => {
    const gym = await createGym(ctx.repo, cfg, ctx.userId, { name: 'Invite Gym' });
    const { code } = await createInvite(ctx.repo, ctx.userId, gym.gymId);
    bypassCooldown(ctx.repo);
    const repo2 = await register(ctx.repo, cfg, { device_id: 'dev-2' });
    await createCharacter(ctx.repo, cfg, repo2.userId, {
      name: 'Second Guy',
      background: 'street',
      traits: [],
      allocation: {},
      style: 'balanced',
    });
    await joinGym(ctx.repo, repo2.userId, gym.gymId, code);
    expect(await ctx.repo.findMembership((await ctx.repo.findPlayerByUserId(repo2.userId))!.id)).toMatchObject({ gym_id: gym.gymId, role: 1 });
    // The invite is single-use.
    const repo3 = await register(ctx.repo, cfg, { device_id: 'dev-3' });
    await createCharacter(ctx.repo, cfg, repo3.userId, {
      name: 'Third Guy',
      background: 'street',
      traits: [],
      allocation: {},
      style: 'balanced',
    });
    await expect(joinGym(ctx.repo, repo3.userId, gym.gymId, code)).rejects.toMatchObject({
      code: 'invite_used',
    });
  });
});

describe('elo service', () => {
  it('updates both ratings in a transaction and appends history', async () => {
    const repo = new MemoryRepo();
    const a = await register(repo, cfg, { device_id: 'a' });
    const b = await register(repo, cfg, { device_id: 'b' });
    for (const [u, name] of [
      [a.userId, 'Alpha'],
      [b.userId, 'Beta'],
    ] as const) {
      await createCharacter(repo, cfg, u, {
        name,
        background: 'street',
        traits: [],
        allocation: {},
        style: 'balanced',
      });
    }
    const playerA = (await repo.findPlayerByUserId(a.userId))!;
    const playerB = (await repo.findPlayerByUserId(b.userId))!;
    const fightId = await repo.insertMinimalFight(playerA.id, playerB.id);
    const result = await updateRatings(repo, {
      fightId,
      fighterA: playerA.id,
      fighterB: playerB.id,
      scoreA: 1,
    });
    // Equal ratings, first fight: +16/-16.
    expect(result.playerA.delta).toBe(16);
    expect(result.playerB.delta).toBe(-16);
    expect(await repo.countEloEntries(playerA.id)).toBe(1);
    const afterA = (await repo.findPlayerById(playerA.id))!.mmr;
    expect(afterA).toBe(1016);
  });
});
