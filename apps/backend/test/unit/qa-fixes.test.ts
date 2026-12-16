import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryRepo } from '../../src/service/memoryRepo.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { executeDailyAction } from '../../src/service/dailyActionService.js';
import { createCharacter } from '../../src/service/playerService.js';
import { register } from '../../src/service/authService.js';
import {
  bonusStatus,
  gymBonus,
  GYM_CAP,
} from '../../src/domain/gym.js';
import { injuryUntilFrom } from '../../src/domain/injury.js';
import { addDays, daysBetween } from '../../src/domain/fatigue.js';

const cfg: AppConfig = loadConfig({ RNG_SALT: 'test-salt' });

// ---------- M1: injury blocks exactly the rolled number of days ----------

describe('M1: injury_until covers exactly the rolled days', () => {
  it('a 2-day injury blocks today and tomorrow only', () => {
    const today = '2026-07-10';
    const until = injuryUntilFrom(today, 2);
    expect(until).toBe('2026-07-11'); // today + 1, not today + 2
    // Block check used everywhere: today <= injury_until.
    expect(today <= until).toBe(true);
    expect(addDays(today, 1) <= until).toBe(true);
    expect(addDays(today, 2) <= until).toBe(false);
  });

  it('days_left shown on the injury day equals the rolled duration', () => {
    for (const days of [2, 3, 4, 5, 10]) {
      const today = '2026-07-10';
      const until = injuryUntilFrom(today, days);
      expect(daysBetween(today, until) + 1).toBe(days);
    }
  });

  it('a 4-day normal injury never locks a 5th day', () => {
    const today = '2026-08-01';
    const until = injuryUntilFrom(today, 4);
    expect(addDays(today, 4) <= until).toBe(false);
  });
});

// ---------- M3: gym bonusStatus probes the specialization's own stat ----------

describe('M3: bonusStatus for specialized gyms', () => {
  it('specialized gym reaches max at >= 70% activity (own stats, vision 1.4)', () => {
    // Old bug: probing punch_power for a wrestling gym (foreign stat, 0.5
    // modifier) reported 'partial' at every activity level.
    expect(bonusStatus(1.0, 2)).toBe('max');
    expect(bonusStatus(0.7, 2)).toBe('max');
  });

  it('specialized gym below full activity is partial', () => {
    expect(bonusStatus(0.5, 2)).toBe('partial');
    expect(bonusStatus(0.69, 1)).toBe('partial');
  });

  it('universal gym and zero activity behave as before', () => {
    expect(bonusStatus(0.7, null)).toBe('max');
    expect(bonusStatus(0.5, null)).toBe('partial');
    expect(bonusStatus(0, 1)).toBe('none');
    expect(bonusStatus(0, null)).toBe('none');
  });

  it('own-stat bonus scales to the cap; foreign stat stays half', () => {
    expect(gymBonus(1, 1, 'punch_power')).toBe(GYM_CAP);
    expect(gymBonus(1, 2, 'punch_power')).toBeCloseTo(GYM_CAP / 2);
  });
});

// ---------- M4: ledger/wallet consistency when no wallet row exists ----------

describe('M4: applyLedgerChange without a wallet row', () => {
  let repo: MemoryRepo;
  let playerId: number;

  beforeEach(async () => {
    repo = new MemoryRepo();
    const { userId } = await register(repo, cfg, { device_id: 'dev-m4' });
    await createCharacter(repo, cfg, userId, {
      name: 'Ledger Guy',
      background: 'boxing',
      traits: [],
      allocation: { speed: 10 },
      style: 'striker',
    });
    playerId = (await repo.findPlayerByUserId(userId))!.id;
  });

  it('positive delta writes the ledger and keeps wallet/ledger consistent', async () => {
    const before = (await repo.getWallet(playerId)).soft_currency;
    await repo.applyLedgerChange(playerId, 1, 150, 1, 42);
    const wallet = await repo.getWallet(playerId);
    expect(wallet.soft_currency).toBe(before + 150);
    const entry = repo.ledger.at(-1)!;
    expect(entry.delta).toBe(150);
    expect(entry.reason).toBe(1);
  });

  it('negative delta with no wallet row throws and writes no ledger entry', async () => {
    repo.wallets.delete(playerId); // simulate the missing-wallet state
    const ledgerLenBefore = repo.ledger.filter((e) => e.player_id === playerId).length;
    await expect(repo.applyLedgerChange(playerId, 1, -50, 3)).rejects.toThrow();
    expect(repo.ledger.filter((e) => e.player_id === playerId).length).toBe(ledgerLenBefore);
  });

  it('positive delta with no wallet row creates it and writes the ledger', async () => {
    const ledgerBefore = repo.ledger.filter((e) => e.player_id === playerId).length;
    repo.wallets.delete(playerId);
    await repo.applyLedgerChange(playerId, 1, 150, 1, 42);
    expect((await repo.getWallet(playerId)).soft_currency).toBe(150);
    expect(repo.ledger.filter((e) => e.player_id === playerId).length).toBe(ledgerBefore + 1);
  });

  it('negative delta within the balance is fine', async () => {
    const before = (await repo.getWallet(playerId)).soft_currency;
    await repo.applyLedgerChange(playerId, 1, -100, 3);
    const wallet = await repo.getWallet(playerId);
    expect(wallet.soft_currency).toBe(before - 100);
  });
});

// ---------- M5: same_training_streak resets after a gap ----------

describe('M5: same_training_streak reset on a gap of days', () => {
  let repo: MemoryRepo;
  let userId: number;
  let playerId: number;

  beforeEach(async () => {
    repo = new MemoryRepo();
    const reg = await register(repo, cfg, { device_id: 'dev-m5' });
    userId = reg.userId;
    await createCharacter(repo, cfg, userId, {
      name: 'Streak Guy',
      background: 'boxing',
      traits: [],
      allocation: { speed: 10 },
      style: 'striker',
    });
    playerId = (await repo.findPlayerByUserId(userId))!.id;
  });

  async function train(key: string): Promise<void> {
    await executeDailyAction(repo, cfg, userId, {
      endpoint: 'POST /v1/daily-action',
      idempotencyKey: key,
      kind: 'training',
      input: { training_id: 1, place: 'home' },
    });
    for (const action of repo.dailyActions) {
      action.created_at = new Date(Date.now() - 61_000);
    }
  }

  it('consecutive days on the same training grow the streak', async () => {
    await train('d1');
    expect((await repo.getFatigueState(playerId)).same_training_streak).toBe(1);
    // Simulate that the previous action happened yesterday.
    const fstate = await repo.getFatigueState(playerId);
    await repo.upsertFatigueState({ ...fstate, last_action: addDays(utcToday(), -1) });
    await train('d2');
    expect((await repo.getFatigueState(playerId)).same_training_streak).toBe(2);
  });

  it('a gap of 2+ idle days resets the streak to 1', async () => {
    await train('d1');
    await train('d2'); // needs the yesterday shift to grow; see helper below
    // Rebuild a 2-day-old streak state manually.
    const fstate = await repo.getFatigueState(playerId);
    await repo.upsertFatigueState({
      ...fstate,
      last_action: addDays(utcToday(), -3),
      same_training_streak: 3,
    });
    await train('d3');
    expect((await repo.getFatigueState(playerId)).same_training_streak).toBe(1);
  });
});

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}
