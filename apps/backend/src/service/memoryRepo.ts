import type {
  BracketRow,
  CareerRecord,
  FightRow,
  FatigueStateRow,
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
import { TRAININGS_CATALOG } from '../domain/trainingsCatalog.js';

/**
 * In-memory Repo implementation. Mirrors the SQL semantics closely enough
 * for service and endpoint tests without a database. Integrity checks that
 * Postgres enforces (unique indexes, FK) are reproduced where services rely
 * on them.
 */
export class MemoryRepo implements Repo {
  users = new Map<number, UserRow & { status: number }>();
  nextUserId = 1;
  devices: { user_id: number; device_id: string; platform: number | null }[] = [];
  sessions = new Map<string, { id: string; user_id: number; refresh_hash: string; expires_at: Date }>();
  nextSessionId = 1;

  players = new Map<number, PlayerRow>();
  nextPlayerId = 1;
  playerStats = new Map<number, PlayerStatsRow>();
  playerByUser = new Map<number, number>();
  playerNames = new Set<string>(); // lowercased

  fatigueStates = new Map<number, FatigueStateRow>();
  dailyActions: {
    id: number;
    player_id: number;
    action_date: string;
    seq_in_day: number;
    action_type: number;
    training_id: number;
    fatigue_after: number;
    result: unknown;
    created_at: Date;
  }[] = [];
  nextActionId = 1;
  statHistory: { player_id: number; day: string; delta: Record<string, number>; training_id: number }[] = [];

  gyms = new Map<number, GymRow>();
  nextGymId = 1;
  gymMembers = new Map<string, GymMemberRow>(); // key: gymId:playerId
  gymInvites = new Map<string, { gym_id: number; code: string; created_by: number; used_by: number | null }>();

  wallets = new Map<number, WalletRow>();
  ledger: { player_id: number; currency: number; delta: number; reason: number; ref_id?: number }[] = [];

  eloHistory: {
    player_id: number;
    fight_id: number;
    delta: number;
    mmr_before: number;
    mmr_after: number;
  }[] = [];
  idempotency = new Map<string, IdempotentResponse>(); // key: playerId:endpoint:key

  async transaction<T>(fn: (tx: Repo) => Promise<T>): Promise<T> {
    // Single-threaded in-memory store: no real transactionality needed.
    return fn(this);
  }

  async insertUser(email: string | null, passwordHash: string | null): Promise<number> {
    if (email) {
      for (const u of this.users.values()) {
        if (u.email?.toLowerCase() === email.toLowerCase()) {
          throw new Error('duplicate email');
        }
      }
    }
    const id = this.nextUserId++;
    this.users.set(id, { id, email, password_hash: passwordHash, status: 1 });
    return id;
  }

  async findUserByEmail(email: string): Promise<UserRow | null> {
    for (const u of this.users.values()) {
      if (u.email?.toLowerCase() === email.toLowerCase()) {
        return { id: u.id, email: u.email, password_hash: u.password_hash };
      }
    }
    return null;
  }

  async upsertDevice(userId: number, deviceId: string, platform: number | null): Promise<void> {
    const existing = this.devices.find((d) => d.user_id === userId && d.device_id === deviceId);
    if (existing) {
      existing.platform = platform;
    } else {
      this.devices.push({ user_id: userId, device_id: deviceId, platform });
    }
  }

  async insertSession(userId: number, refreshHash: string, expiresAt: Date): Promise<void> {
    const id = `s${this.nextSessionId++}`;
    this.sessions.set(refreshHash, { id, user_id: userId, refresh_hash: refreshHash, expires_at: expiresAt });
  }

  async findSessionByRefreshHash(
    hash: string,
  ): Promise<{ id: string; user_id: number; expires_at: Date } | null> {
    const s = this.sessions.get(hash);
    if (!s) return null;
    return { id: s.id, user_id: s.user_id, expires_at: s.expires_at };
  }

  async deleteSession(id: string): Promise<void> {
    for (const [hash, s] of this.sessions) {
      if (s.id === id) this.sessions.delete(hash);
    }
  }

  async insertPlayer(data: {
    user_id: number;
    name: string;
    weight_class: number;
    style: number;
    background: number;
    traits: number[];
  }): Promise<number> {
    const lower = data.name.toLowerCase();
    if (this.playerNames.has(lower)) throw new Error('duplicate name');
    if (this.playerByUser.has(data.user_id)) throw new Error('player exists for user');
    const id = this.nextPlayerId++;
    this.playerNames.add(lower);
    this.players.set(id, {
      id,
      user_id: data.user_id,
      is_bot: false,
      name: data.name,
      weight_class: data.weight_class,
      style: data.style,
      background: data.background,
      traits: [...data.traits],
      mmr: 1000,
      form: 100,
      created_at: new Date(),
    });
    this.playerByUser.set(data.user_id, id);
    return id;
  }

  async insertBotPlayer(data: {
    name: string;
    weight_class: number;
    style: number;
    background: number;
    traits: number[];
    mmr: number;
    form: number;
  }): Promise<number> {
    const lower = data.name.toLowerCase();
    if (this.playerNames.has(lower)) throw new Error('duplicate name');
    const id = this.nextPlayerId++;
    this.playerNames.add(lower);
    this.players.set(id, {
      id,
      user_id: null,
      is_bot: true,
      name: data.name,
      weight_class: data.weight_class,
      style: data.style,
      background: data.background,
      traits: [...data.traits],
      mmr: data.mmr,
      form: data.form,
      created_at: new Date(),
    });
    return id;
  }

  async insertPlayerStats(
    playerId: number,
    stats: Record<string, number>,
    potential: Record<string, number>,
  ): Promise<void> {
    this.playerStats.set(playerId, { player_id: playerId, stats: { ...stats }, potential: { ...potential }, version: 1 });
  }

  async findPlayerByUserId(userId: number): Promise<PlayerRow | null> {
    const pid = this.playerByUser.get(userId);
    return pid ? (this.players.get(pid) ?? null) : null;
  }

  async findPlayerById(playerId: number): Promise<PlayerRow | null> {
    return this.players.get(playerId) ?? null;
  }

  /** No row locking in memory; per-player serialization comes from the JS event loop. */
  async lockPlayerForUpdate(_playerId: number): Promise<void> {}

  async playerNameExists(name: string): Promise<boolean> {
    return this.playerNames.has(name.toLowerCase());
  }

  async getStats(playerId: number): Promise<PlayerStatsRow | null> {
    return this.playerStats.get(playerId) ?? null;
  }

  async updateStatsOptimistic(
    playerId: number,
    stats: Record<string, number>,
    expectedVersion: number,
  ): Promise<boolean> {
    const row = this.playerStats.get(playerId);
    if (!row || row.version !== expectedVersion) return false;
    row.stats = { ...stats };
    row.version += 1;
    return true;
  }

  async updateForm(playerId: number, form: number): Promise<void> {
    const p = this.players.get(playerId);
    if (p) p.form = Math.max(0, Math.min(100, form));
  }

  async updateMmr(playerId: number, mmr: number): Promise<void> {
    const p = this.players.get(playerId);
    if (p) p.mmr = mmr;
  }

  async topPlayersByMmr(limit: number): Promise<{ player_id: number; name: string; mmr: number }[]> {
    return [...this.players.values()]
      .sort((a, b) => b.mmr - a.mmr)
      .slice(0, limit)
      .map((p) => ({ player_id: p.id, name: p.name, mmr: p.mmr }));
  }

  async findSystemSparringPartner(playerId: number): Promise<{ id: number; name: string } | null> {
    const me = this.players.get(playerId);
    if (!me) return null;
    let best: PlayerRow | null = null;
    for (const p of this.players.values()) {
      if (p.id === playerId) continue;
      if (!best || Math.abs(p.mmr - me.mmr) < Math.abs(best.mmr - me.mmr)) best = p;
    }
    return best ? { id: best.id, name: best.name } : null;
  }

  async getFatigueState(playerId: number): Promise<FatigueStateRow> {
    let state = this.fatigueStates.get(playerId);
    if (!state) {
      state = {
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
      this.fatigueStates.set(playerId, state);
    }
    return { ...state, sparring_dates: [...state.sparring_dates] };
  }

  async upsertFatigueState(state: FatigueStateRow): Promise<void> {
    this.fatigueStates.set(state.player_id, { ...state, sparring_dates: [...state.sparring_dates] });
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
    this.dailyActions.push({
      id: this.nextActionId++,
      ...data,
      created_at: new Date(),
    });
  }

  async countActionsOnDate(playerId: number, date: string): Promise<number> {
    return this.dailyActions.filter((a) => a.player_id === playerId && a.action_date === date).length;
  }

  async countAllActions(playerId: number): Promise<number> {
    return this.dailyActions.filter((a) => a.player_id === playerId).length;
  }

  async getLastActionAt(playerId: number): Promise<Date | null> {
    let last: Date | null = null;
    for (const a of this.dailyActions) {
      if (a.player_id === playerId && (last === null || a.created_at > last)) last = a.created_at;
    }
    return last;
  }

  async statHistorySums(playerId: number): Promise<Record<string, number>> {
    const sums: Record<string, number> = {};
    for (const h of this.statHistory) {
      if (h.player_id !== playerId) continue;
      for (const [k, v] of Object.entries(h.delta)) {
        sums[k] = (sums[k] ?? 0) + v;
      }
    }
    return sums;
  }

  async insertStatHistory(
    playerId: number,
    day: string,
    delta: Record<string, number>,
    trainingId: number,
  ): Promise<void> {
    this.statHistory.push({ player_id: playerId, day, delta, training_id: trainingId });
  }

  async listTrainings(): Promise<TrainingRow[]> {
    return TRAININGS_CATALOG.map((t) => ({
      id: t.id,
      name: { ...t.name },
      intensity: t.intensity,
      effects: { ...t.effects } as Record<string, number>,
      enabled: t.enabled,
    }));
  }

  async getTraining(id: number): Promise<TrainingRow | null> {
    const t = TRAININGS_CATALOG.find((x) => x.id === id);
    if (!t) return null;
    return { id: t.id, name: { ...t.name }, intensity: t.intensity, effects: { ...t.effects } as Record<string, number>, enabled: t.enabled };
  }

  async insertGym(data: { name: string; owner_id: number; spec: number | null }): Promise<number> {
    const lower = data.name.toLowerCase();
    for (const g of this.gyms.values()) {
      if (g.name.toLowerCase() === lower) throw new Error('duplicate gym name');
    }
    const id = this.nextGymId++;
    this.gyms.set(id, { id, name: data.name, owner_id: data.owner_id, spec: data.spec, treasury: 0 });
    return id;
  }

  async findGymById(gymId: number): Promise<GymRow | null> {
    return this.gyms.get(gymId) ?? null;
  }

  async gymNameExists(name: string): Promise<boolean> {
    const lower = name.toLowerCase();
    for (const g of this.gyms.values()) {
      if (g.name.toLowerCase() === lower) return true;
    }
    return false;
  }

  async insertGymMember(gymId: number, playerId: number, role: number): Promise<void> {
    for (const m of this.gymMembers.values()) {
      if (m.player_id === playerId) throw new Error('already in a gym');
    }
    this.gymMembers.set(`${gymId}:${playerId}`, { gym_id: gymId, player_id: playerId, role });
  }

  async removeGymMember(playerId: number): Promise<void> {
    for (const [key, m] of this.gymMembers) {
      if (m.player_id === playerId) this.gymMembers.delete(key);
    }
  }

  async setPlayerGym(playerId: number, gymId: number | null): Promise<void> {
    const p = this.players.get(playerId);
    if (p) (p as PlayerRow & { gym_id?: number | null }).gym_id = gymId;
  }

  async findMembership(playerId: number): Promise<GymMemberRow | null> {
    for (const m of this.gymMembers.values()) {
      if (m.player_id === playerId) return { ...m };
    }
    return null;
  }

  async listGymMembers(gymId: number): Promise<{ player_id: number; name: string; role: number }[]> {
    const out: { player_id: number; name: string; role: number }[] = [];
    for (const m of this.gymMembers.values()) {
      if (m.gym_id !== gymId) continue;
      const p = this.players.get(m.player_id);
      out.push({ player_id: m.player_id, name: p?.name ?? `player:${m.player_id}`, role: m.role });
    }
    return out;
  }

  async countGymMembers(gymId: number): Promise<number> {
    let n = 0;
    for (const m of this.gymMembers.values()) {
      if (m.gym_id === gymId) n++;
    }
    return n;
  }

  async countMembersActedSince(gymId: number, sinceDate: string): Promise<number> {
    const memberIds = new Set<number>();
    for (const m of this.gymMembers.values()) {
      if (m.gym_id === gymId) memberIds.add(m.player_id);
    }
    const acted = new Set<number>();
    for (const a of this.dailyActions) {
      if (memberIds.has(a.player_id) && a.action_date >= sinceDate) acted.add(a.player_id);
    }
    return acted.size;
  }

  async updateGymTreasury(gymId: number, delta: number): Promise<void> {
    const g = this.gyms.get(gymId);
    if (g) g.treasury += delta;
  }

  async insertGymInvite(gymId: number, code: string, createdBy: number): Promise<void> {
    if (this.gymInvites.has(code)) throw new Error('duplicate code');
    this.gymInvites.set(code, { gym_id: gymId, code, created_by: createdBy, used_by: null });
  }

  async findInviteByCode(code: string): Promise<{ gym_id: number; used_by: number | null } | null> {
    const inv = this.gymInvites.get(code);
    return inv ? { gym_id: inv.gym_id, used_by: inv.used_by } : null;
  }

  async markInviteUsed(code: string, playerId: number): Promise<void> {
    const inv = this.gymInvites.get(code);
    if (inv) inv.used_by = playerId;
  }

  async findActiveInviteCode(gymId: number): Promise<string | null> {
    // Map preserves insertion order: the last unused invite is the latest.
    let latest: string | null = null;
    for (const inv of this.gymInvites.values()) {
      if (inv.gym_id === gymId && inv.used_by === null) latest = inv.code;
    }
    return latest;
  }

  async careerRecord(playerId: number): Promise<CareerRecord> {
    let wins = 0;
    let losses = 0;
    for (const b of this.brackets) {
      if (b.winner_id === null) continue;
      const participated = b.player_a === playerId || b.player_b === playerId;
      if (b.winner_id === playerId) wins += 1;
      else if (participated) losses += 1;
    }
    let titles = 0;
    let defenses = 0;
    for (const c of this.championships.values()) {
      if (c.player_id === playerId) {
        titles += 1;
        defenses += c.defenses;
      }
    }
    return { wins, losses, titles, defenses };
  }

  async listGyms(): Promise<GymRow[]> {
    return [...this.gyms.values()].map((g) => ({ ...g }));
  }

  async grantStartingCurrency(playerId: number, amount: number): Promise<void> {
    this.wallets.set(playerId, { player_id: playerId, soft_currency: amount, hard_currency: 0 });
    this.ledger.push({ player_id: playerId, currency: 1, delta: amount, reason: 4 });
  }

  async getWallet(playerId: number): Promise<WalletRow> {
    // Return a copy: SQL rows are snapshots, not live references.
    const w = this.wallets.get(playerId);
    return w ? { ...w } : { player_id: playerId, soft_currency: 0, hard_currency: 0 };
  }

  async applyLedgerChange(
    playerId: number,
    currency: 1 | 2,
    delta: number,
    reason: number,
    refId?: number,
  ): Promise<void> {
    const w = this.wallets.get(playerId) ?? { player_id: playerId, soft_currency: 0, hard_currency: 0 };
    const field = currency === 1 ? 'soft_currency' : 'hard_currency';
    const next = w[field] + delta;
    if (next < 0) throw new Error('insufficient funds');
    w[field] = next;
    this.wallets.set(playerId, w);
    this.ledger.push({ player_id: playerId, currency, delta, reason, ref_id: refId });
  }

  async countEloEntries(playerId: number): Promise<number> {
    return this.eloHistory.filter((e) => e.player_id === playerId).length;
  }

  async insertEloHistory(data: {
    player_id: number;
    fight_id: number;
    delta: number;
    mmr_before: number;
    mmr_after: number;
  }): Promise<void> {
    this.eloHistory.push({ ...data });
  }

  async insertMinimalFight(fighterA: number, fighterB: number): Promise<number> {
    return this.insertFight({
      tournament_id: null,
      bracket_id: null,
      fighter_a: fighterA,
      fighter_b: fighterB,
      stats_snapshot: {},
      tactics_snapshot: {},
      engine_version: 1,
      engine_seed: 0,
      result: null,
      events_url: null,
    });
  }

  async findIdempotentResponse(
    playerId: number,
    endpoint: string,
    key: string,
  ): Promise<IdempotentResponse | null> {
    return this.idempotency.get(`${playerId}:${endpoint}:${key}`) ?? null;
  }

  async saveIdempotentResponse(
    playerId: number,
    endpoint: string,
    key: string,
    statusCode: number,
    response: unknown,
  ): Promise<void> {
    this.idempotency.set(`${playerId}:${endpoint}:${key}`, { status_code: statusCode, response });
  }

  // ---- stage 2: tournaments / fights / notifications / championships ----

  engineVersions: { version: number; config: unknown; active: boolean }[] = [];
  tournaments = new Map<number, TournamentRow>();
  nextTournamentId = 1;
  registrations = new Map<string, RegistrationRow>(); // `${tournamentId}:${playerId}`
  brackets: BracketRow[] = [];
  nextBracketId = 1;
  fights = new Map<number, FightRow>();
  nextFightId = 1;
  notifications: NotificationRow[] = [];
  nextNotificationId = 1;
  championships = new Map<number, { player_id: number; season: number; defenses: number }>();

  async getActiveEngineVersion(): Promise<{ version: number; config: unknown } | null> {
    const active = this.engineVersions.find((v) => v.active);
    return active ? { version: active.version, config: active.config } : null;
  }

  async ensureEngineVersion(version: number, config: unknown): Promise<void> {
    const existing = this.engineVersions.find((v) => v.version === version);
    if (existing) {
      existing.config = config;
      return;
    }
    // Only one active row may exist (docs/database.md).
    for (const v of this.engineVersions) v.active = false;
    this.engineVersions.push({ version, config, active: true });
  }

  async upsertTournamentSeason(data: {
    season: number;
    state: number;
    reg_opens_at: Date;
    reg_closes_at: Date;
    config: unknown;
    engine_version: number;
  }): Promise<number> {
    const existing = [...this.tournaments.values()].find((t) => t.season === data.season);
    if (existing) return existing.id;
    const id = this.nextTournamentId++;
    this.tournaments.set(id, {
      id,
      season: data.season,
      state: data.state,
      reg_opens_at: data.reg_opens_at,
      reg_closes_at: data.reg_closes_at,
      bracket_size: null,
      config: data.config,
      engine_version: data.engine_version,
      champion_player_id: null,
      finished_at: null,
    });
    return id;
  }

  async findTournamentBySeason(season: number): Promise<TournamentRow | null> {
    return [...this.tournaments.values()].find((t) => t.season === season) ?? null;
  }

  async findTournamentById(id: number): Promise<TournamentRow | null> {
    return this.tournaments.get(id) ?? null;
  }

  async updateTournamentState(
    id: number,
    state: number,
    patch?: { bracket_size?: number; champion_player_id?: number; finished_at?: Date },
  ): Promise<void> {
    const t = this.tournaments.get(id);
    if (!t) throw new Error('tournament not found');
    t.state = state;
    if (patch?.bracket_size !== undefined) t.bracket_size = patch.bracket_size;
    if (patch?.champion_player_id !== undefined) t.champion_player_id = patch.champion_player_id;
    if (patch?.finished_at !== undefined) t.finished_at = patch.finished_at;
  }

  async registerPlayer(
    tournamentId: number,
    playerId: number,
    tactics: unknown,
    seedMmr: number,
    tacticsSet = false,
  ): Promise<boolean> {
    const key = `${tournamentId}:${playerId}`;
    if (this.registrations.has(key)) return false;
    this.registrations.set(key, {
      tournament_id: tournamentId,
      player_id: playerId,
      tactics,
      tactics_set: tacticsSet,
      seed_mmr: seedMmr,
      seed_number: null,
    });
    return true;
  }

  async updateRegistrationTactics(
    tournamentId: number,
    playerId: number,
    tactics: unknown,
  ): Promise<void> {
    const reg = this.registrations.get(`${tournamentId}:${playerId}`);
    if (reg) {
      reg.tactics = tactics;
      reg.tactics_set = true;
    }
  }

  async listRegistrations(tournamentId: number): Promise<RegistrationRow[]> {
    return [...this.registrations.values()]
      .filter((r) => r.tournament_id === tournamentId)
      .map((r) => ({ ...r, tactics: r.tactics }));
  }

  async setRegistrationSeed(tournamentId: number, playerId: number, seedNumber: number): Promise<void> {
    const reg = this.registrations.get(`${tournamentId}:${playerId}`);
    if (reg) reg.seed_number = seedNumber;
  }

  async countRegistrations(tournamentId: number): Promise<number> {
    return (await this.listRegistrations(tournamentId)).length;
  }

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
    const id = this.nextBracketId++;
    this.brackets.push({ id, winner_id: null, fight_id: null, ...data });
    return id;
  }

  async findBracket(tournamentId: number, round: number, matchSlot: number): Promise<BracketRow | null> {
    return (
      this.brackets.find(
        (b) => b.tournament_id === tournamentId && b.round === round && b.match_slot === matchSlot,
      ) ?? null
    );
  }

  async listBrackets(tournamentId: number, round?: number): Promise<BracketRow[]> {
    return this.brackets
      .filter((b) => b.tournament_id === tournamentId && (round === undefined || b.round === round))
      .map((b) => ({ ...b }));
  }

  async updateBracketWinner(
    bracketId: number,
    winnerId: number | null,
    status: number,
    fightId: number | null,
  ): Promise<void> {
    const b = this.brackets.find((x) => x.id === bracketId);
    if (!b) throw new Error('bracket not found');
    b.winner_id = winnerId;
    b.status = status;
    b.fight_id = fightId;
  }

  async setBracketTitleFight(bracketId: number, isTitleFight: boolean): Promise<void> {
    const b = this.brackets.find((x) => x.id === bracketId);
    if (b) b.is_title_fight = isTitleFight;
  }

  async countWinsInTournament(tournamentId: number, playerId: number): Promise<number> {
    return this.brackets.filter(
      (b) => b.tournament_id === tournamentId && b.winner_id === playerId && !b.is_bye,
    ).length;
  }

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
    const id = this.nextFightId++;
    this.fights.set(id, { id, simulated_at: new Date(), ...data });
    return id;
  }

  async findFightById(id: number): Promise<FightRow | null> {
    return this.fights.get(id) ?? null;
  }

  async countFightsOfPlayer(playerId: number): Promise<number> {
    let n = 0;
    for (const f of this.fights.values()) {
      if (f.fighter_a === playerId || f.fighter_b === playerId) n++;
    }
    return n;
  }

  async insertNotification(userId: number, type: string, payload: unknown): Promise<void> {
    this.notifications.push({
      id: this.nextNotificationId++,
      user_id: userId,
      type,
      payload,
      read_at: null,
      created_at: new Date(),
    });
  }

  async listNotifications(userId: number, limit = 50): Promise<NotificationRow[]> {
    return this.notifications
      .filter((n) => n.user_id === userId)
      .slice(-limit)
      .reverse();
  }

  async markNotificationsRead(userId: number): Promise<void> {
    for (const n of this.notifications) {
      if (n.user_id === userId) n.read_at = new Date();
    }
  }

  async countUnreadNotifications(userId: number): Promise<number> {
    return this.notifications.filter((n) => n.user_id === userId && n.read_at === null).length;
  }

  schedulerState = new Map<string, unknown>();

  async upsertSchedulerState(key: string, payload: unknown): Promise<void> {
    this.schedulerState.set(key, payload);
  }

  async getSchedulerState(key: string): Promise<unknown | null> {
    return this.schedulerState.get(key) ?? null;
  }

  async insertChampionship(playerId: number, season: number): Promise<void> {
    this.championships.set(season, { player_id: playerId, season, defenses: 0 });
  }

  async findChampionshipBySeason(
    season: number,
  ): Promise<{ player_id: number; defenses: number } | null> {
    const c = this.championships.get(season);
    return c ? { player_id: c.player_id, defenses: c.defenses } : null;
  }

  async incrementChampionshipDefenses(playerId: number): Promise<void> {
    for (const c of this.championships.values()) {
      if (c.player_id === playerId) c.defenses += 1;
    }
  }

  async listChampions(): Promise<
    { player_id: number; name: string; season: number; defenses: number }[]
  > {
    const out: { player_id: number; name: string; season: number; defenses: number }[] = [];
    for (const c of this.championships.values()) {
      const p = this.players.get(c.player_id);
      out.push({
        player_id: c.player_id,
        name: p?.name ?? 'unknown',
        season: c.season,
        defenses: c.defenses,
      });
    }
    return out.sort((a, b) => b.season - a.season);
  }

  async topPlayersByWins(limit: number): Promise<{ player_id: number; name: string; wins: number }[]> {
    // Wins in implemented bouts only: both fighters present, no BYE walkover.
    const wins = new Map<number, number>();
    for (const b of this.brackets) {
      if (b.is_bye || b.player_a === null || b.player_b === null || b.winner_id === null) continue;
      wins.set(b.winner_id, (wins.get(b.winner_id) ?? 0) + 1);
    }
    return [...wins.entries()]
      .map(([playerId, w]) => ({ player_id: playerId, name: this.players.get(playerId)?.name ?? 'unknown', wins: w }))
      .sort((a, b) => b.wins - a.wins || a.name.localeCompare(b.name))
      .slice(0, limit);
  }
}
