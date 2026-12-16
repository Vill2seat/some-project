import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { runner } from 'node-pg-migrate';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { PgRepo } from '../../src/service/pgRepo.js';
import { loadConfig, type AppConfig } from '../../src/config.js';
import { buildServer } from '../../src/app.js';
import { TRAININGS_CATALOG } from '../../src/domain/trainingsCatalog.js';
import { STAT_KEYS } from '../../src/domain/stats.js';

/**
 * Integration tests against a real PostgreSQL. Skipped when DATABASE_URL is
 * not set or the server is unreachable, so `npm test` stays green without
 * Docker. To run: `npm run db:up` in apps/backend, then set DATABASE_URL.
 * The suite applies pending migrations itself and truncates app tables, so
 * it needs a throwaway/dev database.
 */

const databaseUrl = process.env.DATABASE_URL ?? null;

let pool: Pool | null = null;
let reachable = false;
if (databaseUrl) {
  pool = new Pool({ connectionString: databaseUrl, max: 5 });
  try {
    await pool.query('SELECT 1');
    reachable = true;
  } catch {
    reachable = false;
  }
}

const d = describe;
d.skipIf(!reachable)('pg integration (real database)', () => {
  let repo: PgRepo;
  let cfg: AppConfig;
  let app: FastifyInstance;
  const run = Math.floor(Date.now() / 1000) % 100000; // unique-ish suffix per run

  beforeAll(async () => {
    const p = pool!;
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../src/db/migrations');
    await runner({
      databaseUrl: databaseUrl!,
      dir,
      direction: 'up',
      migrationsTable: 'pgmigrations',
      count: 1000,
      log: () => {},
    });
    // Throwaway data only: reset app tables for deterministic assertions.
    await p.query(`
      TRUNCATE audit_log, stat_history, elo_history, fights, brackets, daily_actions,
        fatigue_state, player_stats, players, gym_members, gym_invites, gyms,
        currency_ledger, push_tokens, sessions, devices, registrations, users,
        idempotency_keys, engine_versions, scheduler_state, tournaments, wallets,
        notifications, championships RESTART IDENTITY CASCADE
    `);
    repo = new PgRepo(p);
    cfg = loadConfig({ RNG_SALT: 'pg-test-salt', JWT_SECRET: 'pg-test-secret' });
    app = buildServer({ repo, config: cfg, disableRateLimit: true });
  });

  afterAll(async () => {
    await app.close();
    await pool?.end();
  });

  it('seed matches the trainings catalog (id, name, intensity, effects)', async () => {
    const { rows } = await pool!.query<{
      id: number;
      name_i18n: { ru: string; en: string };
      intensity: number;
      effects: Record<string, number>;
      enabled: boolean;
    }>('SELECT id, name_i18n, intensity, effects, enabled FROM trainings ORDER BY id');
    expect(rows.length).toBe(TRAININGS_CATALOG.length);
    for (const def of TRAININGS_CATALOG) {
      const row = rows.find((r) => r.id === def.id);
      expect(row, `training ${def.id} missing`).toBeDefined();
      expect(row!.name_i18n).toEqual(def.name);
      expect(row!.intensity).toBe(def.intensity);
      expect(row!.effects).toEqual(def.effects);
      expect(row!.enabled).toBe(true);
    }
  });

  async function registerDevice(device: string, email?: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { device_id: device, ...(email ? { email, password: 'password123' } : {}) },
    });
    expect(res.statusCode).toBe(201);
    return res.json().accessToken;
  }

  it('full flow: register, create character, daily action, gym (PgRepo transactions)', async () => {
    const token = await registerDevice(`pg-dev-${run}`, `pg-${run}@example.com`);
    const headers = { authorization: `Bearer ${token}` };

    const created = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { ...headers, 'idempotency-key': `pg-create-${run}` },
      payload: {
        name: `Pg Fighter ${run}`,
        background: 'street',
        traits: ['iron_chin'],
        allocation: { speed: 5, chin: 5 },
        style: 'striker',
      },
    });
    expect(created.statusCode).toBe(201);

    // Idempotent replay through the database-backed idempotency_keys table.
    const replay = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers: { ...headers, 'idempotency-key': `pg-create-${run}` },
      payload: {
        name: `Pg Fighter ${run}`,
        background: 'street',
        traits: ['iron_chin'],
        allocation: { speed: 5, chin: 5 },
        style: 'striker',
      },
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.json()).toEqual(created.json());

    // Daily action through the transactional PgTxRepo path.
    const action = await app.inject({
      method: 'POST',
      url: '/v1/daily-action',
      headers: { ...headers, 'idempotency-key': `pg-action-${run}` },
      payload: { place: 'home', training_id: 1 },
    });
    expect(action.statusCode).toBe(200);
    expect(action.json().result).toBe('training');

    // Stat history is written server-side (fractional deltas per stat).
    const { rows: history } = await pool!.query(
      'SELECT player_id, day, delta FROM stat_history',
    );
    expect(history.length).toBeGreaterThan(0);
    expect(Object.keys(history[0]!.delta).length).toBeGreaterThan(0);
  });

  it('never returns numeric stats, potential, fatigue or form (leak guard, end to end)', async () => {
    const token = await registerDevice(`pg-leak-${run}`, `pg-leak-${run}@example.com`);
    const headers = { authorization: `Bearer ${token}`, 'idempotency-key': `x-${run}` };

    const create = await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers,
      payload: {
        name: `Leak Guard ${run}`,
        background: 'karate',
        traits: ['engine'],
        allocation: { speed: 4 },
        style: 'striker',
      },
    });
    expect(create.statusCode).toBe(201);

    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${token}` } });
    expect(me.statusCode).toBe(200);
    const trainings = await app.inject({ method: 'GET', url: '/v1/trainings', headers: { authorization: `Bearer ${token}` } });
    expect(trainings.statusCode).toBe(200);

    const bodies = [create.body, me.body, trainings.body].join('\n');
    // No stat keys anywhere (key position in JSON; human-readable focus
    // labels may legitimately contain the same English words as values).
    for (const key of STAT_KEYS) {
      expect(bodies).not.toContain(`"${key}":`);
    }
    // No hidden-server-number fields.
    for (const field of ['potential', 'fatigue', 'form', 'stats', 'earned']) {
      expect(bodies).not.toContain(`"${field}":`);
    }
  });

  it('gym flow: create with fee, invite, join (ledger-backed)', async () => {
    const ownerToken = await registerDevice(`pg-owner-${run}`, `pg-owner-${run}@example.com`);
    const memberToken = await registerDevice(`pg-member-${run}`, `pg-member-${run}@example.com`);
    const ownerHeaders = { authorization: `Bearer ${ownerToken}`, 'idempotency-key': `og-${run}` };
    const memberHeaders = { authorization: `Bearer ${memberToken}`, 'idempotency-key': `mg-${run}` };

    for (const [h, name] of [
      [ownerHeaders, `Pg Gym ${run}`],
      [memberHeaders, `Pg Member ${run}`],
    ] as const) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/players',
        headers: h,
        payload: { name, background: 'street', traits: [], allocation: {}, style: 'balanced' },
      });
      expect(res.statusCode).toBe(201);
    }

    const gym = await app.inject({
      method: 'POST',
      url: '/v1/gyms',
      headers: ownerHeaders,
      payload: { name: `Iron Temple ${run}`, spec: 'boxing' },
    });
    expect(gym.statusCode).toBe(201);
    const gymId = gym.json().gym.gymId;

    // Fee went through the ledger.
    const { rows: ledger } = await pool!.query<{ reason: number; delta: string }>(
      'SELECT reason, delta FROM currency_ledger WHERE reason = 3 ORDER BY id DESC LIMIT 1',
    );
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0]!.delta)).toBe(-cfg.gymFeeSoft);

    const invite = await app.inject({
      method: 'POST',
      url: `/v1/gyms/${gymId}/invites`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(invite.statusCode).toBe(201);
    const code = invite.json().code;

    const join = await app.inject({
      method: 'POST',
      url: `/v1/gyms/${gymId}/join`,
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { invite_code: code },
    });
    expect(join.statusCode).toBe(200);

    // Single-use: the same code is dead.
    const other = await registerDevice(`pg-other-${run}`);
    const replayJoin = await app.inject({
      method: 'POST',
      url: `/v1/gyms/${gymId}/join`,
      headers: { authorization: `Bearer ${other}` },
      payload: { invite_code: code },
    });
    expect(replayJoin.statusCode).toBeGreaterThanOrEqual(400);

    // Contract additions on the real database:
    // - by-code resolution (HTTP, any authenticated user);
    // - owner sees the current code only while it is unused;
    // - career counts bracket results and championship facts.
    const byCode = await app.inject({
      method: 'GET',
      url: `/v1/gyms/by-code/${code}`,
      headers: { authorization: `Bearer ${other}` },
    });
    expect(byCode.statusCode).toBe(200);
    expect(byCode.json()).toEqual({ gym_id: gymId, name: `Iron Temple ${run}` });

    const noCode = await app.inject({
      method: 'GET',
      url: '/v1/gyms/by-code/pg-no-such-code',
      headers: { authorization: `Bearer ${other}` },
    });
    expect(noCode.statusCode).toBe(404);

    // The invite was consumed by the join: the owner view has no active code.
    const ownerView = await app.inject({
      method: 'GET',
      url: `/v1/gyms/${gymId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(ownerView.json().invite_code).toBeUndefined();
    const fresh = await app.inject({
      method: 'POST',
      url: `/v1/gyms/${gymId}/invites`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const ownerView2 = await app.inject({
      method: 'GET',
      url: `/v1/gyms/${gymId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(ownerView2.json().invite_code).toBe(fresh.json().code);
    // Member id is in the roster for the sparring partner picker.
    expect(ownerView2.json().members.length).toBe(2);
    expect(ownerView2.json().members.every((m: { player_id: number }) => Number.isInteger(m.player_id))).toBe(true);

    // Career: one bracket win, one loss, one title with a defense.
    const { rows: ownerRow } = await pool!.query<{ id: string }>(
      'SELECT id FROM players WHERE name = $1',
      [`Pg Gym ${run}`],
    );
    const ownerId = Number(ownerRow[0]!.id);
    // Brackets reference tournaments; create a minimal season row.
    const { rows: tRows } = await pool!.query<{ id: string }>(
      `INSERT INTO tournaments (season, state, reg_opens_at, reg_closes_at, config, engine_version)
       VALUES ($1, 4, now(), now(), '{}', 1) RETURNING id`,
      [run],
    );
    const tournamentId = Number(tRows[0]!.id);
    await repo.insertBracket({ tournament_id: tournamentId, round: 1, match_slot: 0, player_a: ownerId, player_b: null, is_bye: true, is_title_fight: false, status: 2 });
    await repo.updateBracketWinner(1, ownerId, 2, null);
    await repo.insertBracket({ tournament_id: tournamentId, round: 2, match_slot: 0, player_a: ownerId, player_b: null, is_bye: true, is_title_fight: false, status: 2 });
    await repo.updateBracketWinner(2, null, 2, null); // not finished: not counted
    await repo.insertChampionship(ownerId, 1);
    await repo.incrementChampionshipDefenses(ownerId);
    const career = await repo.careerRecord(ownerId);
    expect(career).toEqual({ wins: 1, losses: 0, titles: 1, defenses: 1 });
  });

  it('M2: N parallel requests with one Idempotency-Key apply the effect exactly once', async () => {
    const token = await registerDevice(`pg-race-${run}`, `pg-race-${run}@example.com`);
    const headers = {
      authorization: `Bearer ${token}`,
      'idempotency-key': `race-${run}`,
    };
    await app.inject({
      method: 'POST',
      url: '/v1/players',
      headers,
      payload: { name: `Race Fighter ${run}`, background: 'street', traits: [], allocation: {}, style: 'balanced' },
    });

    const N = 8;
    const results = await Promise.allSettled(
      Array.from({ length: N }, () =>
        app.inject({
          method: 'POST',
          url: '/v1/daily-action',
          headers,
          payload: { place: 'home', training_id: 1 },
        }),
      ),
    );
    const fulfilled = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<
      Awaited<ReturnType<typeof app.inject>>
    >[];
    expect(fulfilled.length).toBe(N);
    for (const r of fulfilled) {
      expect(r.value.statusCode).toBe(200);
    }
    // Every response is the same stored replay. PG jsonb normalizes key
    // order, so compare canonical (key-sorted) JSON, not raw strings.
    const canonical = (v: unknown): string =>
      JSON.stringify(v, Object.keys(v as object).sort());
    const bodies = new Set(fulfilled.map((r) => canonical(r.value.json())));
    expect(bodies.size).toBe(1);

    // Exactly one effect: one daily action, one seq_in_day.
    const { rows: actions } = await pool!.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM daily_actions da JOIN players p ON p.id = da.player_id WHERE p.name = $1',
      [`Race Fighter ${run}`],
    );
    expect(Number(actions[0]!.n)).toBe(1);
    const { rows: seqs } = await pool!.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM daily_actions da JOIN players p ON p.id = da.player_id
       WHERE p.name = $1 AND da.seq_in_day = 1`,
      [`Race Fighter ${run}`],
    );
    expect(Number(seqs[0]!.n)).toBe(1);
  });

  it('M4: applyLedgerChange keeps wallet and ledger consistent without a wallet row', async () => {
    const { rows: u } = await pool!.query<{ id: number }>(
      'INSERT INTO users (email, password_hash) VALUES (NULL, NULL) RETURNING id',
    );
    const { rows: p } = await pool!.query<{ id: number }>(
      'INSERT INTO players (user_id, name, weight_class) VALUES ($1, $2, 1) RETURNING id',
      [u[0]!.id, `Ledger Player ${run}`],
    );
    const playerId = p[0]!.id;

    // Positive delta with no wallet row: creates it, writes the ledger.
    await repo.applyLedgerChange(playerId, 1, 120, 4);
    const wallet = await repo.getWallet(playerId);
    expect(wallet.soft_currency).toBe(120);
    let { rows: ledger } = await pool!.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM currency_ledger WHERE player_id = $1',
      [playerId],
    );
    expect(Number(ledger[0]!.n)).toBe(1);

    // Remove the wallet, then go negative: refused BEFORE the ledger write.
    await pool!.query('DELETE FROM wallets WHERE player_id = $1', [playerId]);
    await expect(repo.applyLedgerChange(playerId, 1, -50, 3)).rejects.toThrow('insufficient funds');
    ({ rows: ledger } = await pool!.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM currency_ledger WHERE player_id = $1',
      [playerId],
    ));
    expect(Number(ledger[0]!.n)).toBe(1); // no orphan ledger entry
    const { rows: wallets } = await pool!.query(
      'SELECT player_id FROM wallets WHERE player_id = $1',
      [playerId],
    );
    expect(wallets).toHaveLength(0); // still no wallet row
  });
});
