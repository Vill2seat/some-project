/**
 * Data-access port. All business logic lives in services; repository
 * implementations (pg / in-memory) contain only storage logic.
 */

export interface UserRow {
  id: number;
  email: string | null;
  password_hash: string | null;
}

export interface PlayerRow {
  id: number;
  /** null for tournament filler bots (vision 1.3). */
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

export interface PlayerStatsRow {
  player_id: number;
  stats: Record<string, number>; // stat key -> integer value
  potential: Record<string, number>;
  version: number;
}

export interface FatigueStateRow {
  player_id: number;
  fatigue: number;
  skipped_days: number;
  last_action: string | null; // ISO date
  last_training_id: number | null;
  same_training_streak: number;
  sparring_dates: string[]; // ISO dates
  injury_until: string | null; // ISO date, inclusive
  injury_kind: number | null;
}

export interface TrainingRow {
  id: number;
  name: { ru: string; en: string };
  intensity: number;
  effects: Record<string, number>;
  enabled: boolean;
}

export interface GymRow {
  id: number;
  name: string;
  owner_id: number;
  spec: number | null;
  treasury: number;
}

export interface GymMemberRow {
  gym_id: number;
  player_id: number;
  role: number; // 1 member, 2 coach, 3 owner
}

/** Public career facts (fight results + belt); safe for API responses. */
export interface CareerRecord {
  wins: number;
  losses: number;
  titles: number;
  defenses: number;
}

export interface WalletRow {
  player_id: number;
  soft_currency: number;
  hard_currency: number;
}

export interface IdempotentResponse {
  status_code: number;
  response: unknown;
}

export interface TournamentRow {
  id: number;
  season: number;
  state: number; // 0 pending, 1 registration, 2 locked, 3 running, 4 finished, 5 cancelled
  reg_opens_at: Date;
  reg_closes_at: Date;
  bracket_size: number | null;
  config: unknown; // engine config snapshot
  engine_version: number;
  champion_player_id: number | null;
  finished_at: Date | null;
}

export interface RegistrationRow {
  tournament_id: number;
  player_id: number;
  tactics: unknown; // tactics snapshot chosen at registration/deadline
  /** True once the player made their one explicit tactics choice. */
  tactics_set: boolean;
  seed_mmr: number;
  seed_number: number | null;
}

export interface BracketRow {
  id: number;
  tournament_id: number;
  round: number;
  match_slot: number;
  player_a: number | null;
  player_b: number | null;
  winner_id: number | null;
  is_bye: boolean;
  is_title_fight: boolean;
  status: number; // 0 pending, 1 simulated, 2 walkover
  fight_id: number | null;
}

export interface FightRow {
  id: number;
  tournament_id: number | null;
  bracket_id: number | null;
  fighter_a: number;
  fighter_b: number;
  stats_snapshot: unknown;
  tactics_snapshot: unknown;
  engine_version: number;
  engine_seed: number;
  result: unknown | null;
  events_url: string | null;
  simulated_at: Date | null;
}

export interface NotificationRow {
  id: number;
  user_id: number;
  type: string;
  payload: unknown;
  read_at: Date | null;
  created_at: Date;
}

export interface Repo {
  /** Run fn inside a transaction; rollback on throw. */
  transaction<T>(fn: (tx: Repo) => Promise<T>): Promise<T>;

  // ---- users & sessions ----
  insertUser(email: string | null, passwordHash: string | null): Promise<number>;
  findUserByEmail(email: string): Promise<UserRow | null>;
  upsertDevice(userId: number, deviceId: string, platform: number | null): Promise<void>;
  insertSession(userId: number, refreshHash: string, expiresAt: Date): Promise<void>;
  findSessionByRefreshHash(
    hash: string,
  ): Promise<{ id: string; user_id: number; expires_at: Date } | null>;
  deleteSession(id: string): Promise<void>;

  // ---- players ----
  insertPlayer(data: {
    user_id: number;
    name: string;
    weight_class: number;
    style: number;
    background: number;
    traits: number[];
  }): Promise<number>;
  /** Tournament filler bot: no user account, is_bot = true. */
  insertBotPlayer(data: {
    name: string;
    weight_class: number;
    style: number;
    background: number;
    traits: number[];
    mmr: number;
    form: number;
  }): Promise<number>;
  insertPlayerStats(
    playerId: number,
    stats: Record<string, number>,
    potential: Record<string, number>,
  ): Promise<void>;
  findPlayerByUserId(userId: number): Promise<PlayerRow | null>;
  findPlayerById(playerId: number): Promise<PlayerRow | null>;
  /**
   * Row-level lock on the player inside the current transaction (no-op for
   * repos without row locking). Serializes per-player mutations so concurrent
   * requests with one Idempotency-Key cannot double-apply: the loser waits
   * for the winner's commit and then replays the stored response.
   */
  lockPlayerForUpdate(playerId: number): Promise<void>;
  playerNameExists(name: string): Promise<boolean>;
  getStats(playerId: number): Promise<PlayerStatsRow | null>;
  updateStatsOptimistic(
    playerId: number,
    stats: Record<string, number>,
    expectedVersion: number,
  ): Promise<boolean>;
  updateForm(playerId: number, form: number): Promise<void>;
  updateMmr(playerId: number, mmr: number): Promise<void>;
  topPlayersByMmr(limit: number): Promise<{ player_id: number; name: string; mmr: number }[]>;
  findSystemSparringPartner(playerId: number): Promise<{ id: number; name: string } | null>;

  // ---- fatigue state & daily actions ----
  getFatigueState(playerId: number): Promise<FatigueStateRow>;
  upsertFatigueState(state: FatigueStateRow): Promise<void>;
  insertDailyAction(data: {
    player_id: number;
    action_date: string;
    seq_in_day: number;
    action_type: number;
    training_id: number;
    fatigue_after: number;
    result: unknown;
  }): Promise<void>;
  countActionsOnDate(playerId: number, date: string): Promise<number>;
  countAllActions(playerId: number): Promise<number>;
  getLastActionAt(playerId: number): Promise<Date | null>;
  statHistorySums(playerId: number): Promise<Record<string, number>>;
  insertStatHistory(
    playerId: number,
    day: string,
    delta: Record<string, number>,
    trainingId: number,
  ): Promise<void>;

  // ---- trainings ----
  listTrainings(): Promise<TrainingRow[]>;
  getTraining(id: number): Promise<TrainingRow | null>;

  // ---- gyms ----
  insertGym(data: { name: string; owner_id: number; spec: number | null }): Promise<number>;
  findGymById(gymId: number): Promise<GymRow | null>;
  gymNameExists(name: string): Promise<boolean>;
  insertGymMember(gymId: number, playerId: number, role: number): Promise<void>;
  removeGymMember(playerId: number): Promise<void>;
  setPlayerGym(playerId: number, gymId: number | null): Promise<void>;
  findMembership(playerId: number): Promise<GymMemberRow | null>;
  listGymMembers(gymId: number): Promise<{ player_id: number; name: string; role: number }[]>;
  countGymMembers(gymId: number): Promise<number>;
  countMembersActedSince(gymId: number, sinceDate: string): Promise<number>;
  updateGymTreasury(gymId: number, delta: number): Promise<void>;
  insertGymInvite(gymId: number, code: string, createdBy: number): Promise<void>;
  findInviteByCode(code: string): Promise<{ gym_id: number; used_by: number | null } | null>;
  markInviteUsed(code: string, playerId: number): Promise<void>;
  /** Latest unused invite code of a gym (read-only view for the owner). */
  findActiveInviteCode(gymId: number): Promise<string | null>;
  /** Public career record: bout results and belt facts (no body stats). */
  careerRecord(playerId: number): Promise<CareerRecord>;
  listGyms(): Promise<GymRow[]>;

  // ---- wallet (ledger-based; wallets table is a cache) ----
  grantStartingCurrency(playerId: number, amount: number): Promise<void>;
  getWallet(playerId: number): Promise<WalletRow>;
  applyLedgerChange(
    playerId: number,
    currency: 1 | 2,
    delta: number,
    reason: number,
    refId?: number,
  ): Promise<void>;

  // ---- elo ----
  countEloEntries(playerId: number): Promise<number>;
  insertEloHistory(data: {
    player_id: number;
    fight_id: number;
    delta: number;
    mmr_before: number;
    mmr_after: number;
  }): Promise<void>;
  /** Test helper: minimal fight row so elo_history FK holds (stage 2 owns fights). */
  insertMinimalFight(fighterA: number, fighterB: number): Promise<number>;

  // ---- idempotency ----
  findIdempotentResponse(
    playerId: number,
    endpoint: string,
    key: string,
  ): Promise<IdempotentResponse | null>;
  saveIdempotentResponse(
    playerId: number,
    endpoint: string,
    key: string,
    statusCode: number,
    response: unknown,
  ): Promise<void>;

  // ---- engine versions (docs/database.md: exactly one active) ----
  getActiveEngineVersion(): Promise<{ version: number; config: unknown } | null>;
  ensureEngineVersion(version: number, config: unknown): Promise<void>;

  // ---- tournaments (stage 2) ----
  upsertTournamentSeason(data: {
    season: number;
    state: number;
    reg_opens_at: Date;
    reg_closes_at: Date;
    config: unknown;
    engine_version: number;
  }): Promise<number>;
  findTournamentBySeason(season: number): Promise<TournamentRow | null>;
  findTournamentById(id: number): Promise<TournamentRow | null>;
  updateTournamentState(
    id: number,
    state: number,
    patch?: { bracket_size?: number; champion_player_id?: number; finished_at?: Date },
  ): Promise<void>;
  registerPlayer(
    tournamentId: number,
    playerId: number,
    tactics: unknown,
    seedMmr: number,
    tacticsSet?: boolean,
  ): Promise<boolean>; // false if already registered (idempotent)
  updateRegistrationTactics(tournamentId: number, playerId: number, tactics: unknown): Promise<void>;
  listRegistrations(tournamentId: number): Promise<RegistrationRow[]>;
  setRegistrationSeed(tournamentId: number, playerId: number, seedNumber: number): Promise<void>;
  countRegistrations(tournamentId: number): Promise<number>;

  insertBracket(data: {
    tournament_id: number;
    round: number;
    match_slot: number;
    player_a: number | null;
    player_b: number | null;
    is_bye: boolean;
    is_title_fight: boolean;
    status: number;
  }): Promise<number>;
  findBracket(tournamentId: number, round: number, matchSlot: number): Promise<BracketRow | null>;
  listBrackets(tournamentId: number, round?: number): Promise<BracketRow[]>;
  updateBracketWinner(
    bracketId: number,
    winnerId: number | null,
    status: number,
    fightId: number | null,
  ): Promise<void>;
  setBracketTitleFight(bracketId: number, isTitleFight: boolean): Promise<void>;
  countWinsInTournament(tournamentId: number, playerId: number): Promise<number>;

  insertFight(data: {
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
  }): Promise<number>;
  findFightById(id: number): Promise<FightRow | null>;
  countFightsOfPlayer(playerId: number): Promise<number>;

  // ---- notifications (functional, tech-stack 2.6) ----
  insertNotification(userId: number, type: string, payload: unknown): Promise<void>;
  listNotifications(userId: number, limit?: number): Promise<NotificationRow[]>;
  markNotificationsRead(userId: number): Promise<void>;
  countUnreadNotifications(userId: number): Promise<number>;

  // ---- scheduler state (run journal; the Redis lock guards concurrency) ----
  upsertSchedulerState(key: string, payload: unknown): Promise<void>;
  getSchedulerState(key: string): Promise<unknown | null>;

  // ---- championships (belt / hall of fame, vision 1.3) ----
  insertChampionship(playerId: number, season: number): Promise<void>;
  findChampionshipBySeason(season: number): Promise<{ player_id: number; defenses: number } | null>;
  incrementChampionshipDefenses(playerId: number): Promise<void>;
  listChampions(): Promise<{ player_id: number; name: string; season: number; defenses: number }[]>;
  /**
   * Wins leaderboard: victories in implemented bouts (both fighters present,
   * no BYE walkovers), public career numbers only.
   */
  topPlayersByWins(limit: number): Promise<{ player_id: number; name: string; wins: number }[]>;
}
