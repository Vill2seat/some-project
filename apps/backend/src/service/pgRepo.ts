import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type {
  BracketRow,
  CareerRecord,
  FatigueStateRow,
  FightRow,
  GymMemberRow,
  GymRow,
  IdempotentResponse,
  NotificationRow,
  PlayerRow,
  PlayerStatsRow,
  RegistrationRow,
  Repo,
  TournamentRow,
  TrainingRow,
  UserRow,
  WalletRow,
} from './repo.js';

/**
 * PostgreSQL Repo implementation. Storage only — all business logic lives in
 * services. Mutating service flows run inside transaction(): a PgTxRepo bound
 * to a dedicated client executes every query there.
 */

const STAT_COLUMNS = [
  'punch_power',
  'punch_acc',
  'kicks',
  'clinch',
  'td',
  'td_def',
  'sub',
  'sub_def',
  'wrestling',
  'gnp',
  'endurance',
  'speed',
  'chin',
] as const;

export class PgRepo implements Repo {
  protected pool: Pool | null;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async close(): Promise<void> {
    await this.pool?.end();
  }

  /** Query execution point; PgTxRepo overrides it to use the tx client. */
  protected async exec<T extends QueryResultRow>(text: string, values?: unknown[]): Promise<T[]> {
    const res = await this.pool!.query<T>(text, values);
    return res.rows;
  }

  async transaction<T>(fn: (tx: Repo) => Promise<T>): Promise<T> {
    const client = await this.pool!.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(new PgTxRepo(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Connection already broken — nothing to roll back.
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async insertUser(email: string | null, passwordHash: string | null): Promise<number> {
    const rows = await this.exec<{ id: number }>(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id',
      [email, passwordHash],
    );
    return Number(rows[0]!.id);
  }

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const rows = await this.exec<{ id: number; email: string | null; password_hash: string | null }>(
      'SELECT id, email, password_hash FROM users WHERE email = $1',
      [email],
    );
    return rows[0] ?? null;
  }

  async upsertDevice(userId: number, deviceId: string, platform: number | null): Promise<void> {
    await this.exec(
      `INSERT INTO devices (user_id, device_id, platform) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, device_id) DO UPDATE SET last_seen = now(), platform = EXCLUDED.platform`,
      [userId, deviceId, platform],
    );
  }

  async insertSession(userId: number, refreshHash: string, expiresAt: Date): Promise<void> {
    await this.exec('INSERT INTO sessions (user_id, refresh_hash, expires_at) VALUES ($1, $2, $3)', [
      userId,
      refreshHash,
      expiresAt,
    ]);
  }

  async findSessionByRefreshHash(
    hash: string,
  ): Promise<{ id: string; user_id: number; expires_at: Date } | null> {
    const rows = await this.exec<{ id: string; user_id: string; expires_at: Date }>(
      'SELECT id, user_id, expires_at FROM sessions WHERE refresh_hash = $1',
      [hash],
    );
    const row = rows[0];
    return row ? { id: row.id, user_id: Number(row.user_id), expires_at: row.expires_at } : null;
  }

  async deleteSession(id: string): Promise<void> {
    await this.exec('DELETE FROM sessions WHERE id = $1', [id]);
  }

  async insertPlayer(data: {
    user_id: number;
    name: string;
    weight_class: number;
    style: number;
    background: number;
    traits: number[];
  }): Promise<number> {
    const rows = await this.exec<{ id: number }>(
      `INSERT INTO players (user_id, name, weight_class, style, background, traits)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [data.user_id, data.name, data.weight_class, data.style, data.background, data.traits],
    );
    return Number(rows[0]!.id);
  }

  async insertPlayerStats(
    playerId: number,
    stats: Record<string, number>,
    potential: Record<string, number>,
  ): Promise<void> {
    const cols = STAT_COLUMNS.map((c) => `"${c}"`).join(', ');
    const placeholders = STAT_COLUMNS.map((_, i) => `$${i + 2}`).join(', ');
    const values = STAT_COLUMNS.map((c) => stats[c]);
    await this.exec(
      `INSERT INTO player_stats (player_id, ${cols}, potential)
       VALUES ($1, ${placeholders}, $${STAT_COLUMNS.length + 2})`,
      [playerId, ...values, JSON.stringify(potential)],
    );
  }

  async findPlayerByUserId(userId: number): Promise<PlayerRow | null> {
    const rows = await this.exec<PlayerRowFromDb>('SELECT * FROM players WHERE user_id = $1', [userId]);
    return rows[0] ? mapPlayer(rows[0]) : null;
  }

  async findPlayerById(playerId: number): Promise<PlayerRow | null> {
    const rows = await this.exec<PlayerRowFromDb>('SELECT * FROM players WHERE id = $1', [playerId]);
    return rows[0] ? mapPlayer(rows[0]) : null;
  }

  async lockPlayerForUpdate(playerId: number): Promise<void> {
    // Blocks until concurrent transactions touching this player row commit;
    // the subsequent idempotency check then sees their committed response.
    await this.exec('SELECT id FROM players WHERE id = $1 FOR UPDATE', [playerId]);
  }

  async playerNameExists(name: string): Promise<boolean> {
    const rows = await this.exec<{ ok: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM players WHERE lower(name) = lower($1)) AS ok',
      [name],
    );
    return rows[0]!.ok;
  }

  async getStats(playerId: number): Promise<PlayerStatsRow | null> {
    const cols = STAT_COLUMNS.join(', ');
    const rows = await this.exec<Record<string, unknown>>(
      `SELECT player_id, version, potential, ${cols} FROM player_stats WHERE player_id = $1`,
      [playerId],
    );
    const row = rows[0];
    if (!row) return null;
    const stats: Record<string, number> = {};
    for (const c of STAT_COLUMNS) stats[c] = Number(row[c]);
    return {
      player_id: Number(row.player_id),
      stats,
      potential: row.potential as Record<string, number>,
      version: Number(row.version),
    };
  }

  async updateStatsOptimistic(
    playerId: number,
    stats: Record<string, number>,
    expectedVersion: number,
  ): Promise<boolean> {
    const set = STAT_COLUMNS.map((c, i) => `"${c}" = $${i + 3}`).join(', ');
    const values = STAT_COLUMNS.map((c) => stats[c]);
    const rows = await this.exec<{ player_id: number }>(
      `UPDATE player_stats SET ${set}, version = version + 1, updated_at = now()
       WHERE player_id = $1 AND version = $2 RETURNING player_id`,
      [playerId, expectedVersion, ...values],
    );
    return rows.length > 0;
  }

  async updateForm(playerId: number, form: number): Promise<void> {
    await this.exec('UPDATE players SET form = $2 WHERE id = $1', [playerId, form]);
  }

  async updateMmr(playerId: number, mmr: number): Promise<void> {
    await this.exec('UPDATE players SET mmr = $2 WHERE id = $1', [playerId, mmr]);
  }

  async topPlayersByMmr(limit: number): Promise<{ player_id: number; name: string; mmr: number }[]> {
    const rows = await this.exec<{ id: number; name: string; mmr: number }>(
      'SELECT id, name::text AS name, mmr FROM players ORDER BY mmr DESC LIMIT $1',
      [limit],
    );
    return rows.map((r) => ({ player_id: r.id, name: r.name, mmr: r.mmr }));
  }

  async findSystemSparringPartner(playerId: number): Promise<{ id: number; name: string } | null> {
    const rows = await this.exec<{ id: number; name: string }>(
      `SELECT id, name::text AS name FROM players
       WHERE id <> $1
       ORDER BY abs(mmr - (SELECT mmr FROM players WHERE id = $1))
       LIMIT 1`,
      [playerId],
    );
    return rows[0] ?? null;
  }

  async getFatigueState(playerId: number): Promise<FatigueStateRow> {
    const rows = await this.exec<Record<string, unknown>>(
      `SELECT player_id, fatigue, skipped_days, last_action::text AS last_action, last_training_id,
              same_training_streak, sparring_dates, injury_until::text AS injury_until, injury_kind
       FROM fatigue_state WHERE player_id = $1`,
      [playerId],
    );
    const row = rows[0];
    if (!row) {
      return {
        player_id: playerId,
        fatigue: 0,
        skipped_days: 0,
        last_action: null,
        last_training_id: null,
        same_training_streak: 0,
        sparring_dates: [],
        injury_until: null,
        injury_kind: null,
      };
    }
    return mapFatigueRow(row);
  }

  async upsertFatigueState(state: FatigueStateRow): Promise<void> {
    await this.exec(
      `INSERT INTO fatigue_state (player_id, fatigue, skipped_days, last_action, last_training_id,
                                  same_training_streak, sparring_dates, injury_until, injury_kind)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (player_id) DO UPDATE SET
         fatigue = EXCLUDED.fatigue, skipped_days = EXCLUDED.skipped_days,
         last_action = EXCLUDED.last_action, last_training_id = EXCLUDED.last_training_id,
         same_training_streak = EXCLUDED.same_training_streak, sparring_dates = EXCLUDED.sparring_dates,
         injury_until = EXCLUDED.injury_until, injury_kind = EXCLUDED.injury_kind`,
      [
        state.player_id,
        state.fatigue,
        state.skipped_days,
        state.last_action,
        state.last_training_id,
        state.same_training_streak,
        state.sparring_dates,
        state.injury_until,
        state.injury_kind,
      ],
    );
  }

  async insertDailyAction(data: {
    player_id: number;
    action_date: string;
    seq_in_day: number;
    action_type: number;
    training_id: number;
    fatigue_after: number;
    result: unknown;
  }): Promise<void> {
    await this.exec(
      `INSERT INTO daily_actions (player_id, action_date, seq_in_day, action_type, training_id, fatigue_after, result)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        data.player_id,
        data.action_date,
        data.seq_in_day,
        data.action_type,
        data.training_id,
        data.fatigue_after,
        JSON.stringify(data.result),
      ],
    );
  }

  async countActionsOnDate(playerId: number, date: string): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      'SELECT count(*)::text AS n FROM daily_actions WHERE player_id = $1 AND action_date = $2',
      [playerId, date],
    );
    return Number(rows[0]!.n);
  }

  async countAllActions(playerId: number): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      'SELECT count(*)::text AS n FROM daily_actions WHERE player_id = $1',
      [playerId],
    );
    return Number(rows[0]!.n);
  }

  async getLastActionAt(playerId: number): Promise<Date | null> {
    const rows = await this.exec<{ created_at: Date | null }>(
      'SELECT max(created_at) AS created_at FROM daily_actions WHERE player_id = $1',
      [playerId],
    );
    return rows[0]?.created_at ?? null;
  }

  async statHistorySums(playerId: number): Promise<Record<string, number>> {
    // Fractional deltas are accumulated in stat_history; keys may appear more
    // than once per row, so unnest instead of jsonb_object_keys trickery.
    const rows = await this.exec<{ stat: string; total: number }>(
      `SELECT kv.key AS stat, sum((kv.value)::float) AS total
       FROM stat_history, jsonb_each_text(delta) AS kv
       WHERE player_id = $1
       GROUP BY kv.key`,
      [playerId],
    );
    const sums: Record<string, number> = {};
    for (const r of rows) sums[r.stat] = r.total;
    return sums;
  }

  async insertStatHistory(
    playerId: number,
    day: string,
    delta: Record<string, number>,
    trainingId: number,
  ): Promise<void> {
    await this.exec(
      'INSERT INTO stat_history (player_id, day, delta, training_id) VALUES ($1, $2, $3, $4)',
      [playerId, day, JSON.stringify(delta), trainingId],
    );
  }

  async listTrainings(): Promise<TrainingRow[]> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT id, name_i18n, intensity, effects, enabled FROM trainings ORDER BY id',
    );
    return rows.map(mapTraining);
  }

  async getTraining(id: number): Promise<TrainingRow | null> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT id, name_i18n, intensity, effects, enabled FROM trainings WHERE id = $1',
      [id],
    );
    return rows[0] ? mapTraining(rows[0]) : null;
  }

  async insertGym(data: { name: string; owner_id: number; spec: number | null }): Promise<number> {
    const rows = await this.exec<{ id: number }>(
      'INSERT INTO gyms (name, owner_id, spec) VALUES ($1, $2, $3) RETURNING id',
      [data.name, data.owner_id, data.spec],
    );
    return Number(rows[0]!.id);
  }

  async findGymById(gymId: number): Promise<GymRow | null> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT id, name::text AS name, owner_id, spec, treasury FROM gyms WHERE id = $1',
      [gymId],
    );
    return rows[0] ? mapGym(rows[0]) : null;
  }

  async gymNameExists(name: string): Promise<boolean> {
    const rows = await this.exec<{ ok: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM gyms WHERE lower(name) = lower($1)) AS ok',
      [name],
    );
    return rows[0]!.ok;
  }

  async insertGymMember(gymId: number, playerId: number, role: number): Promise<void> {
    await this.exec('INSERT INTO gym_members (gym_id, player_id, role) VALUES ($1, $2, $3)', [
      gymId,
      playerId,
      role,
    ]);
  }

  async removeGymMember(playerId: number): Promise<void> {
    await this.exec('DELETE FROM gym_members WHERE player_id = $1', [playerId]);
  }

  async setPlayerGym(playerId: number, gymId: number | null): Promise<void> {
    await this.exec('UPDATE players SET gym_id = $2 WHERE id = $1', [playerId, gymId]);
  }

  async findMembership(playerId: number): Promise<GymMemberRow | null> {
    // BIGINT columns arrive as strings from node-pg; coerce them here so
    // service-level comparisons (membership.gym_id === gymId) are numeric.
    const rows = await this.exec<{ gym_id: string; player_id: string; role: number }>(
      'SELECT gym_id, player_id, role FROM gym_members WHERE player_id = $1',
      [playerId],
    );
    const row = rows[0];
    return row
      ? { gym_id: Number(row.gym_id), player_id: Number(row.player_id), role: Number(row.role) }
      : null;
  }

  async listGymMembers(gymId: number): Promise<{ player_id: number; name: string; role: number }[]> {
    const rows = await this.exec<{ player_id: string; name: string; role: number }>(
      `SELECT m.player_id, p.name::text AS name, m.role
       FROM gym_members m JOIN players p ON p.id = m.player_id
       WHERE m.gym_id = $1 ORDER BY m.role DESC, m.joined_at`,
      [gymId],
    );
    return rows.map((r) => ({ player_id: Number(r.player_id), name: r.name, role: Number(r.role) }));
  }

  async countGymMembers(gymId: number): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      'SELECT count(*)::text AS n FROM gym_members WHERE gym_id = $1',
      [gymId],
    );
    return Number(rows[0]!.n);
  }

  async countMembersActedSince(gymId: number, sinceDate: string): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      `SELECT count(DISTINCT da.player_id)::text AS n
       FROM daily_actions da
       JOIN gym_members m ON m.player_id = da.player_id
       WHERE m.gym_id = $1 AND da.action_date >= $2`,
      [gymId, sinceDate],
    );
    return Number(rows[0]!.n);
  }

  async updateGymTreasury(gymId: number, delta: number): Promise<void> {
    await this.exec('UPDATE gyms SET treasury = treasury + $2 WHERE id = $1', [gymId, delta]);
  }

  async insertGymInvite(gymId: number, code: string, createdBy: number): Promise<void> {
    await this.exec('INSERT INTO gym_invites (gym_id, code, created_by) VALUES ($1, $2, $3)', [
      gymId,
      code,
      createdBy,
    ]);
  }

  async findInviteByCode(code: string): Promise<{ gym_id: number; used_by: number | null } | null> {
    const rows = await this.exec<{ gym_id: string; used_by: string | null }>(
      'SELECT gym_id, used_by FROM gym_invites WHERE code = $1',
      [code],
    );
    const row = rows[0];
    return row
      ? { gym_id: Number(row.gym_id), used_by: row.used_by === null ? null : Number(row.used_by) }
      : null;
  }

  async markInviteUsed(code: string, playerId: number): Promise<void> {
    await this.exec('UPDATE gym_invites SET used_by = $2 WHERE code = $1', [code, playerId]);
  }

  async findActiveInviteCode(gymId: number): Promise<string | null> {
    const rows = await this.exec<{ code: string }>(
      'SELECT code FROM gym_invites WHERE gym_id = $1 AND used_by IS NULL ORDER BY id DESC LIMIT 1',
      [gymId],
    );
    return rows[0]?.code ?? null;
  }

  async careerRecord(playerId: number): Promise<CareerRecord> {
    const rows = await this.exec<{
      wins: string;
      losses: string;
      titles: string;
      defenses: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM brackets b WHERE b.winner_id = $1) AS wins,
         (SELECT COUNT(*) FROM brackets b
           WHERE (b.player_a = $1 OR b.player_b = $1)
             AND b.winner_id IS NOT NULL AND b.winner_id <> $1) AS losses,
         (SELECT COUNT(*) FROM championships c WHERE c.player_id = $1) AS titles,
         (SELECT COALESCE(SUM(c.defenses), 0) FROM championships c WHERE c.player_id = $1) AS defenses`,
      [playerId],
    );
    const row = rows[0];
    return {
      wins: Number(row?.wins ?? 0),
      losses: Number(row?.losses ?? 0),
      titles: Number(row?.titles ?? 0),
      defenses: Number(row?.defenses ?? 0),
    };
  }

  async listGyms(): Promise<GymRow[]> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT id, name::text AS name, owner_id, spec, treasury FROM gyms ORDER BY id',
    );
    return rows.map(mapGym);
  }

  async grantStartingCurrency(playerId: number, amount: number): Promise<void> {
    await this.exec(
      `INSERT INTO wallets (player_id, soft_currency) VALUES ($1, $2)
       ON CONFLICT (player_id) DO UPDATE SET soft_currency = wallets.soft_currency + $2, updated_at = now()`,
      [playerId, amount],
    );
    await this.exec(
      'INSERT INTO currency_ledger (player_id, currency, delta, reason) VALUES ($1, 1, $2, 4)',
      [playerId, amount],
    );
  }

  async getWallet(playerId: number): Promise<WalletRow> {
    const rows = await this.exec<{ player_id: string; soft_currency: string; hard_currency: string }>(
      'SELECT player_id, soft_currency, hard_currency FROM wallets WHERE player_id = $1',
      [playerId],
    );
    // NUMERIC arrives as string from node-pg; the wallet is exposed as numbers.
    const row = rows[0];
    return row
      ? {
          player_id: Number(row.player_id),
          soft_currency: Number(row.soft_currency),
          hard_currency: Number(row.hard_currency),
        }
      : { player_id: playerId, soft_currency: 0, hard_currency: 0 };
  }

  async applyLedgerChange(
    playerId: number,
    currency: 1 | 2,
    delta: number,
    reason: number,
    refId?: number,
  ): Promise<void> {
    const field = currency === 1 ? 'soft_currency' : 'hard_currency';
    const rows = await this.exec<{ player_id: number }>(
      `UPDATE wallets SET ${field} = ${field} + $2, updated_at = now()
       WHERE player_id = $1 AND ${field} + $2 >= 0 RETURNING player_id`,
      [playerId, delta],
    );
    if (rows.length === 0) {
      // No wallet row yet: create it if the resulting balance is non-negative.
      let created: { player_id: number }[];
      try {
        created = await this.exec<{ player_id: number }>(
          `INSERT INTO wallets (player_id, ${field}) VALUES ($1, $2)
           ON CONFLICT (player_id) DO UPDATE SET ${field} = wallets.${field} + $2, updated_at = now()
           WHERE wallets.${field} + $2 >= 0
           RETURNING player_id`,
          [playerId, delta],
        );
      } catch (err) {
        // wallets_*_check (23514): the resulting balance would be negative.
        if ((err as { code?: string }).code === '23514') {
          throw new Error('insufficient funds');
        }
        throw err;
      }
      if (created.length === 0) {
        // Concurrent insert with a negative result: refuse BEFORE the ledger
        // write so wallet and ledger never diverge. Services run this inside
        // a transaction, so the whole mutation rolls back.
        throw new Error('insufficient funds');
      }
    }
    await this.exec(
      'INSERT INTO currency_ledger (player_id, currency, delta, reason, ref_id) VALUES ($1, $2, $3, $4, $5)',
      [playerId, currency, delta, reason, refId ?? null],
    );
  }

  async countEloEntries(playerId: number): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      'SELECT count(*)::text AS n FROM elo_history WHERE player_id = $1',
      [playerId],
    );
    return Number(rows[0]!.n);
  }

  async insertEloHistory(data: {
    player_id: number;
    fight_id: number;
    delta: number;
    mmr_before: number;
    mmr_after: number;
  }): Promise<void> {
    await this.exec(
      'INSERT INTO elo_history (player_id, fight_id, delta, mmr_before, mmr_after) VALUES ($1, $2, $3, $4, $5)',
      [data.player_id, data.fight_id, data.delta, data.mmr_before, data.mmr_after],
    );
  }

  async insertMinimalFight(fighterA: number, fighterB: number): Promise<number> {
    const rows = await this.exec<{ id: number }>(
      `INSERT INTO fights (fighter_a, fighter_b, stats_snapshot, tactics_snapshot, engine_version, engine_seed)
       VALUES ($1, $2, '{}', '{}', 1, 0) RETURNING id`,
      [fighterA, fighterB],
    );
    return Number(rows[0]!.id);
  }

  async findIdempotentResponse(
    playerId: number,
    endpoint: string,
    key: string,
  ): Promise<IdempotentResponse | null> {
    const rows = await this.exec<{ status_code: number; response: unknown }>(
      'SELECT status_code, response FROM idempotency_keys WHERE player_id = $1 AND endpoint = $2 AND idem_key = $3',
      [playerId, endpoint, key],
    );
    const r = rows[0];
    return r ? { status_code: r.status_code, response: r.response } : null;
  }

  async saveIdempotentResponse(
    playerId: number,
    endpoint: string,
    key: string,
    statusCode: number,
    response: unknown,
  ): Promise<void> {
    await this.exec(
      `INSERT INTO idempotency_keys (player_id, endpoint, idem_key, status_code, response)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (player_id, endpoint, idem_key) DO NOTHING`,
      [playerId, endpoint, key, statusCode, JSON.stringify(response)],
    );
  }

  // ---- stage 2: bots ----

  async insertBotPlayer(data: {
    name: string;
    weight_class: number;
    style: number;
    background: number;
    traits: number[];
    mmr: number;
    form: number;
  }): Promise<number> {
    const rows = await this.exec<{ id: number }>(
      `INSERT INTO players (user_id, is_bot, name, weight_class, style, background, traits, mmr, form)
       VALUES (NULL, true, $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [data.name, data.weight_class, data.style, data.background, data.traits, data.mmr, data.form],
    );
    return Number(rows[0]!.id);
  }

  // ---- stage 2: engine versions ----

  async getActiveEngineVersion(): Promise<{ version: number; config: unknown } | null> {
    const rows = await this.exec<{ version: number; config: unknown }>(
      'SELECT version, config FROM engine_versions WHERE active = true LIMIT 1',
    );
    const r = rows[0];
    return r ? { version: Number(r.version), config: r.config } : null;
  }

  async ensureEngineVersion(version: number, config: unknown): Promise<void> {
    await this.exec(
      `INSERT INTO engine_versions (version, config, active)
       VALUES ($1, $2, true)
       ON CONFLICT (version) DO UPDATE SET config = EXCLUDED.config, active = true`,
      [version, JSON.stringify(config)],
    );
  }

  // ---- stage 2: tournaments ----

  async upsertTournamentSeason(data: {
    season: number;
    state: number;
    reg_opens_at: Date;
    reg_closes_at: Date;
    config: unknown;
    engine_version: number;
  }): Promise<number> {
    const rows = await this.exec<{ id: number }>(
      `INSERT INTO tournaments (season, state, reg_opens_at, reg_closes_at, config, engine_version)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (season) DO UPDATE
         SET state = EXCLUDED.state,
             reg_opens_at = EXCLUDED.reg_opens_at,
             reg_closes_at = EXCLUDED.reg_closes_at,
             config = EXCLUDED.config,
             engine_version = EXCLUDED.engine_version
       RETURNING id`,
      [data.season, data.state, data.reg_opens_at, data.reg_closes_at, JSON.stringify(data.config), data.engine_version],
    );
    return Number(rows[0]!.id);
  }

  async findTournamentBySeason(season: number): Promise<TournamentRow | null> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT * FROM tournaments WHERE season = $1',
      [season],
    );
    return rows[0] ? mapTournament(rows[0]) : null;
  }

  async findTournamentById(id: number): Promise<TournamentRow | null> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT * FROM tournaments WHERE id = $1',
      [id],
    );
    return rows[0] ? mapTournament(rows[0]) : null;
  }

  async updateTournamentState(
    id: number,
    state: number,
    patch?: { bracket_size?: number; champion_player_id?: number; finished_at?: Date },
  ): Promise<void> {
    await this.exec(
      `UPDATE tournaments
       SET state = $2,
           bracket_size = COALESCE($3, bracket_size),
           champion_player_id = COALESCE($4, champion_player_id),
           finished_at = COALESCE($5, finished_at)
       WHERE id = $1`,
      [id, state, patch?.bracket_size ?? null, patch?.champion_player_id ?? null, patch?.finished_at ?? null],
    );
  }

  async registerPlayer(
    tournamentId: number,
    playerId: number,
    tactics: unknown,
    seedMmr: number,
    tacticsSet = false,
  ): Promise<boolean> {
    const rows = await this.exec<{ player_id: number }>(
      `INSERT INTO registrations (tournament_id, player_id, tactics, tactics_set, seed_mmr)
       VALUES ($1, $2, $3, $5, $4)
       ON CONFLICT (tournament_id, player_id) DO NOTHING
       RETURNING player_id`,
      [tournamentId, playerId, JSON.stringify(tactics), seedMmr, tacticsSet],
    );
    return rows.length > 0;
  }

  async updateRegistrationTactics(tournamentId: number, playerId: number, tactics: unknown): Promise<void> {
    // The write also flips tactics_set: this is the one explicit choice.
    await this.exec(
      'UPDATE registrations SET tactics = $3, tactics_set = true WHERE tournament_id = $1 AND player_id = $2',
      [tournamentId, playerId, JSON.stringify(tactics)],
    );
  }

  async listRegistrations(tournamentId: number): Promise<RegistrationRow[]> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT * FROM registrations WHERE tournament_id = $1',
      [tournamentId],
    );
    return rows.map((r) => ({
      tournament_id: Number(r.tournament_id),
      player_id: Number(r.player_id),
      tactics: r.tactics,
      tactics_set: r.tactics_set === true,
      seed_mmr: Number(r.seed_mmr),
      seed_number: r.seed_number === null ? null : Number(r.seed_number),
    }));
  }

  async setRegistrationSeed(tournamentId: number, playerId: number, seedNumber: number): Promise<void> {
    await this.exec(
      'UPDATE registrations SET seed_number = $3 WHERE tournament_id = $1 AND player_id = $2',
      [tournamentId, playerId, seedNumber],
    );
  }

  async countRegistrations(tournamentId: number): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM registrations WHERE tournament_id = $1',
      [tournamentId],
    );
    return Number(rows[0]!.n);
  }

  // ---- stage 2: brackets ----

  async insertBracket(data: {
    tournament_id: number;
    round: number;
    match_slot: number;
    player_a: number | null;
    player_b: number | null;
    is_bye: boolean;
    is_title_fight: boolean;
    status: number;
  }): Promise<number> {
    const rows = await this.exec<{ id: number }>(
      `INSERT INTO brackets (tournament_id, round, match_slot, player_a, player_b, is_bye, is_title_fight, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [data.tournament_id, data.round, data.match_slot, data.player_a, data.player_b, data.is_bye, data.is_title_fight, data.status],
    );
    return Number(rows[0]!.id);
  }

  async findBracket(tournamentId: number, round: number, matchSlot: number): Promise<BracketRow | null> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT * FROM brackets WHERE tournament_id = $1 AND round = $2 AND match_slot = $3',
      [tournamentId, round, matchSlot],
    );
    return rows[0] ? mapBracket(rows[0]) : null;
  }

  async listBrackets(tournamentId: number, round?: number): Promise<BracketRow[]> {
    const rows = await this.exec<Record<string, unknown>>(
      `SELECT * FROM brackets
       WHERE tournament_id = $1 AND ($2::int IS NULL OR round = $2)
       ORDER BY round, match_slot`,
      [tournamentId, round ?? null],
    );
    return rows.map(mapBracket);
  }

  async updateBracketWinner(
    bracketId: number,
    winnerId: number | null,
    status: number,
    fightId: number | null,
  ): Promise<void> {
    await this.exec(
      'UPDATE brackets SET winner_id = $2, status = $3, fight_id = $4 WHERE id = $1',
      [bracketId, winnerId, status, fightId],
    );
  }

  async setBracketTitleFight(bracketId: number, isTitleFight: boolean): Promise<void> {
    await this.exec('UPDATE brackets SET is_title_fight = $2 WHERE id = $1', [bracketId, isTitleFight]);
  }

  async countWinsInTournament(tournamentId: number, playerId: number): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM brackets WHERE tournament_id = $1 AND winner_id = $2',
      [tournamentId, playerId],
    );
    return Number(rows[0]!.n);
  }

  // ---- stage 2: fights ----

  async insertFight(data: {
    tournament_id: number | null;
    bracket_id: number | null;
    fighter_a: number;
    fighter_b: number;
    stats_snapshot: unknown;
    tactics_snapshot: unknown;
    engine_version: number;
    engine_seed: number;
    result: unknown;
    events_url: string | null;
  }): Promise<number> {
    const rows = await this.exec<{ id: number }>(
      `INSERT INTO fights (tournament_id, bracket_id, fighter_a, fighter_b, stats_snapshot,
                           tactics_snapshot, engine_version, engine_seed, result, events_url, simulated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       RETURNING id`,
      [
        data.tournament_id,
        data.bracket_id,
        data.fighter_a,
        data.fighter_b,
        JSON.stringify(data.stats_snapshot),
        JSON.stringify(data.tactics_snapshot),
        data.engine_version,
        data.engine_seed,
        JSON.stringify(data.result),
        data.events_url,
      ],
    );
    return Number(rows[0]!.id);
  }

  async findFightById(id: number): Promise<FightRow | null> {
    const rows = await this.exec<Record<string, unknown>>('SELECT * FROM fights WHERE id = $1', [id]);
    const r = rows[0];
    if (!r) return null;
    return {
      id: Number(r.id),
      tournament_id: r.tournament_id === null ? null : Number(r.tournament_id),
      bracket_id: r.bracket_id === null ? null : Number(r.bracket_id),
      fighter_a: Number(r.fighter_a),
      fighter_b: Number(r.fighter_b),
      stats_snapshot: r.stats_snapshot,
      tactics_snapshot: r.tactics_snapshot,
      engine_version: Number(r.engine_version),
      engine_seed: Number(r.engine_seed),
      result: r.result,
      events_url: (r.events_url as string | null) ?? null,
      simulated_at: r.simulated_at === null ? null : new Date(r.simulated_at as string),
    };
  }

  async countFightsOfPlayer(playerId: number): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM fights WHERE fighter_a = $1 OR fighter_b = $1',
      [playerId],
    );
    return Number(rows[0]!.n);
  }

  // ---- stage 2: notifications ----

  async insertNotification(userId: number, type: string, payload: unknown): Promise<void> {
    await this.exec(
      'INSERT INTO notifications (user_id, type, payload) VALUES ($1, $2, $3)',
      [userId, type, JSON.stringify(payload)],
    );
  }

  async listNotifications(userId: number, limit = 50): Promise<NotificationRow[]> {
    const rows = await this.exec<Record<string, unknown>>(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2',
      [userId, limit],
    );
    return rows.map(mapNotification);
  }

  async markNotificationsRead(userId: number): Promise<void> {
    await this.exec(
      'UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL',
      [userId],
    );
  }

  async countUnreadNotifications(userId: number): Promise<number> {
    const rows = await this.exec<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL',
      [userId],
    );
    return Number(rows[0]!.n);
  }

  // ---- stage 2: scheduler state ----

  async upsertSchedulerState(key: string, payload: unknown): Promise<void> {
    await this.exec(
      `INSERT INTO scheduler_state (key, payload) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload`,
      [key, JSON.stringify(payload)],
    );
  }

  async getSchedulerState(key: string): Promise<unknown | null> {
    const rows = await this.exec<{ payload: unknown }>(
      'SELECT payload FROM scheduler_state WHERE key = $1',
      [key],
    );
    return rows[0] ? rows[0].payload : null;
  }

  // ---- stage 2: championships ----

  async insertChampionship(playerId: number, season: number): Promise<void> {
    await this.exec(
      'INSERT INTO championships (player_id, season) VALUES ($1, $2) ON CONFLICT (season) DO NOTHING',
      [playerId, season],
    );
  }

  async findChampionshipBySeason(season: number): Promise<{ player_id: number; defenses: number } | null> {
    const rows = await this.exec<{ player_id: number; defenses: number }>(
      'SELECT player_id, defenses FROM championships WHERE season = $1',
      [season],
    );
    const r = rows[0];
    return r ? { player_id: Number(r.player_id), defenses: Number(r.defenses) } : null;
  }

  async incrementChampionshipDefenses(playerId: number): Promise<void> {
    await this.exec(
      'UPDATE championships SET defenses = defenses + 1 WHERE player_id = $1',
      [playerId],
    );
  }

  async listChampions(): Promise<{ player_id: number; name: string; season: number; defenses: number }[]> {
    const rows = await this.exec<{ player_id: number; name: string; season: number; defenses: number }>(
      `SELECT c.player_id, p.name, c.season, c.defenses
       FROM championships c JOIN players p ON p.id = c.player_id
       ORDER BY c.season DESC`,
    );
    return rows.map((r) => ({
      player_id: Number(r.player_id),
      name: r.name,
      season: Number(r.season),
      defenses: Number(r.defenses),
    }));
  }

  async topPlayersByWins(limit: number): Promise<{ player_id: number; name: string; wins: number }[]> {
    // Wins in implemented bouts only: both fighters present, no BYE walkover.
    const rows = await this.exec<{ player_id: number; name: string; wins: string }>(
      `SELECT b.winner_id AS player_id, p.name::text AS name, COUNT(*)::text AS wins
       FROM brackets b
       JOIN players p ON p.id = b.winner_id
       WHERE b.is_bye = false AND b.player_a IS NOT NULL AND b.player_b IS NOT NULL
       GROUP BY b.winner_id, p.name
       ORDER BY COUNT(*) DESC, p.name ASC
       LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({ player_id: Number(r.player_id), name: r.name, wins: Number(r.wins) }));
  }
}

interface PlayerRowFromDb extends QueryResultRow {
  id: number;
  user_id: number | null;
  is_bot: boolean;
  name: string;
  weight_class: number;
  style: number;
  background: number;
  traits: number[];
  mmr: number;
  form: number;
  created_at: Date;
}

function mapPlayer(row: PlayerRowFromDb): PlayerRow {
  return {
    id: Number(row.id),
    user_id: row.user_id === null ? null : Number(row.user_id),
    is_bot: Boolean(row.is_bot),
    name: row.name,
    weight_class: Number(row.weight_class),
    style: Number(row.style),
    background: Number(row.background),
    traits: (row.traits ?? []).map(Number),
    mmr: Number(row.mmr),
    form: Number(row.form),
    created_at: new Date(row.created_at),
  };
}

function mapTournament(r: Record<string, unknown>): TournamentRow {
  return {
    id: Number(r.id),
    season: Number(r.season),
    state: Number(r.state),
    reg_opens_at: new Date(r.reg_opens_at as string),
    reg_closes_at: new Date(r.reg_closes_at as string),
    bracket_size: r.bracket_size === null ? null : Number(r.bracket_size),
    config: r.config,
    engine_version: Number(r.engine_version),
    champion_player_id: r.champion_player_id === null ? null : Number(r.champion_player_id),
    finished_at: r.finished_at === null ? null : new Date(r.finished_at as string),
  };
}

function mapBracket(r: Record<string, unknown>): BracketRow {
  return {
    id: Number(r.id),
    tournament_id: Number(r.tournament_id),
    round: Number(r.round),
    match_slot: Number(r.match_slot),
    player_a: r.player_a === null ? null : Number(r.player_a),
    player_b: r.player_b === null ? null : Number(r.player_b),
    winner_id: r.winner_id === null ? null : Number(r.winner_id),
    is_bye: Boolean(r.is_bye),
    is_title_fight: Boolean(r.is_title_fight),
    status: Number(r.status),
    fight_id: r.fight_id === null ? null : Number(r.fight_id),
  };
}

function mapNotification(r: Record<string, unknown>): NotificationRow {
  return {
    id: Number(r.id),
    user_id: Number(r.user_id),
    type: String(r.type),
    payload: r.payload,
    read_at: r.read_at === null ? null : new Date(r.read_at as string),
    created_at: new Date(r.created_at as string),
  };
}

function mapFatigueRow(row: Record<string, unknown>): FatigueStateRow {
  return {
    player_id: Number(row.player_id),
    fatigue: Number(row.fatigue),
    skipped_days: Number(row.skipped_days),
    last_action: (row.last_action as string | null) ?? null,
    last_training_id: row.last_training_id === null ? null : Number(row.last_training_id),
    same_training_streak: Number(row.same_training_streak),
    sparring_dates: (row.sparring_dates as string[] | null) ?? [],
    injury_until: (row.injury_until as string | null) ?? null,
    injury_kind: row.injury_kind === null ? null : Number(row.injury_kind),
  };
}

function mapTraining(row: Record<string, unknown>): TrainingRow {
  return {
    id: Number(row.id),
    name: row.name_i18n as TrainingRow['name'],
    intensity: Number(row.intensity),
    effects: row.effects as Record<string, number>,
    enabled: Boolean(row.enabled),
  };
}

function mapGym(row: Record<string, unknown>): GymRow {
  return {
    id: Number(row.id),
    name: String(row.name),
    owner_id: Number(row.owner_id),
    spec: row.spec === null ? null : Number(row.spec),
    treasury: Number(row.treasury),
  };
}

/**
 * Transaction-scoped repo: binds the query execution point to a dedicated
 * client so every inherited method runs inside the transaction.
 */
export class PgTxRepo extends PgRepo {
  constructor(private client: PoolClient) {
    super(null as unknown as Pool);
  }

  /** Already inside a transaction: nested calls join it instead of opening one. */
  override async transaction<T>(fn: (tx: Repo) => Promise<T>): Promise<T> {
    return fn(this);
  }

  protected override async exec<T extends QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<T[]> {
    const res = await this.client.query<T>(text, values);
    return res.rows;
  }
}
