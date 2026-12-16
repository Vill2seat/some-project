-- Initial schema, follows docs/database.md. PostgreSQL 15+.
-- Deviations from docs/database.md (reported to the lead):
--   * idempotency_keys — added for Idempotency-Key support (tech-stack.md 2.4).
--   * gym_invites — added for invite-code based joining (vision 1.4).
--   * stat_history / audit_log get a DEFAULT partition so the app can write
--     to any date before scheduled partitions are created.

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============ USERS AND ACCESS ============

CREATE TABLE users (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    external_id     TEXT,
    email           CITEXT UNIQUE,
    password_hash   TEXT,
    status          SMALLINT NOT NULL DEFAULT 1,   -- 1 active, 0 banned, -1 deleted
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ
);
CREATE INDEX idx_users_external ON users (external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_users_status   ON users (status);

CREATE TABLE devices (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      BIGINT NOT NULL REFERENCES users(id),
    device_id    TEXT NOT NULL,
    platform     SMALLINT,
    first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, device_id)
);
CREATE INDEX idx_devices_device ON devices (device_id);

CREATE TABLE sessions (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_hash TEXT NOT NULL,
    expires_at   TIMESTAMPTZ NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_user  ON sessions (user_id);
CREATE UNIQUE INDEX idx_sessions_refresh ON sessions (refresh_hash);

CREATE TABLE push_tokens (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token       TEXT NOT NULL,
    platform    SMALLINT NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, token)
);

-- ============ PLAYER AND STATS ============

CREATE TABLE players (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id        BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    name           CITEXT NOT NULL,
    weight_class   SMALLINT NOT NULL,
    style          SMALLINT NOT NULL DEFAULT 1,    -- 1 striker, 2 wrestler, 3 balanced
    background     SMALLINT NOT NULL DEFAULT 7,
    traits         SMALLINT[] NOT NULL DEFAULT '{}',
    age_months     INT NOT NULL DEFAULT 0,
    mmr            INT NOT NULL DEFAULT 1000,
    form           SMALLINT NOT NULL DEFAULT 100 CHECK (form BETWEEN 0 AND 100),
    belt_count     INT NOT NULL DEFAULT 0,
    current_champ  BOOLEAN NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_players_mmr   ON players (mmr DESC);
CREATE INDEX idx_players_champ ON players (current_champ) WHERE current_champ;
CREATE UNIQUE INDEX idx_players_name ON players (lower(name));

CREATE TABLE player_stats (
    player_id     BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    punch_power   SMALLINT NOT NULL DEFAULT 25,
    punch_acc     SMALLINT NOT NULL DEFAULT 25,
    kicks         SMALLINT NOT NULL DEFAULT 25,
    clinch        SMALLINT NOT NULL DEFAULT 25,
    td            SMALLINT NOT NULL DEFAULT 25,
    td_def        SMALLINT NOT NULL DEFAULT 25,
    sub           SMALLINT NOT NULL DEFAULT 20,
    sub_def       SMALLINT NOT NULL DEFAULT 20,
    wrestling     SMALLINT NOT NULL DEFAULT 25,
    gnp           SMALLINT NOT NULL DEFAULT 20,
    endurance     SMALLINT NOT NULL DEFAULT 25,
    speed         SMALLINT NOT NULL DEFAULT 25,
    chin          SMALLINT NOT NULL DEFAULT 25,
    potential     JSONB NOT NULL,
    version       INT NOT NULL DEFAULT 1,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE stat_history (
    id          BIGINT GENERATED ALWAYS AS IDENTITY,
    player_id   BIGINT NOT NULL,
    day         DATE NOT NULL,
    delta       JSONB NOT NULL,
    training_id SMALLINT,
    PRIMARY KEY (id, day)
) PARTITION BY RANGE (day);
CREATE INDEX idx_stat_history_player ON stat_history (player_id, day DESC);
CREATE TABLE stat_history_default PARTITION OF stat_history DEFAULT;

-- ============ TRAININGS (config in DB, not in code) ============

CREATE TABLE trainings (
    id          SMALLINT PRIMARY KEY,
    name_i18n   JSONB NOT NULL,
    intensity   SMALLINT NOT NULL,
    effects     JSONB NOT NULL,
    min_level   SMALLINT NOT NULL DEFAULT 0,
    enabled     BOOLEAN NOT NULL DEFAULT true
);

-- ============ DAILY ACTIONS ============

CREATE TABLE daily_actions (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id     BIGINT NOT NULL REFERENCES players(id),
    action_date   DATE NOT NULL,
    seq_in_day    SMALLINT NOT NULL DEFAULT 1,
    action_type   SMALLINT NOT NULL DEFAULT 1,     -- 1 training, 2 sparring
    training_id   SMALLINT NOT NULL REFERENCES trainings(id),
    fatigue_after SMALLINT NOT NULL,
    result        JSONB NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_daily_actions_player_date ON daily_actions (player_id, action_date DESC);
CREATE INDEX idx_daily_actions_date ON daily_actions (action_date);

CREATE TABLE fatigue_state (
    player_id         BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    fatigue           SMALLINT NOT NULL DEFAULT 0 CHECK (fatigue BETWEEN 0 AND 100),
    skipped_days      SMALLINT NOT NULL DEFAULT 0,
    last_action       DATE,
    last_training_id  SMALLINT,
    same_training_streak SMALLINT NOT NULL DEFAULT 0,
    sparring_dates    DATE[] NOT NULL DEFAULT '{}',
    injury_until      DATE,
    injury_kind       SMALLINT
);

-- ============ GYMS (MVP) ============

CREATE TABLE gyms (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          CITEXT NOT NULL,
    owner_id      BIGINT NOT NULL REFERENCES players(id),
    spec          SMALLINT,
    treasury      BIGINT NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_gyms_name ON gyms (lower(name));
CREATE INDEX idx_gyms_owner ON gyms (owner_id);

CREATE TABLE gym_members (
    gym_id    BIGINT NOT NULL REFERENCES gyms(id) ON DELETE CASCADE,
    player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    role      SMALLINT NOT NULL DEFAULT 1,         -- 1 member, 2 coach, 3 owner
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (gym_id, player_id)
);
CREATE UNIQUE INDEX idx_gym_members_player ON gym_members (player_id);
CREATE INDEX idx_gym_members_gym ON gym_members (gym_id, role);

ALTER TABLE players ADD COLUMN gym_id BIGINT REFERENCES gyms(id);

CREATE TABLE gym_invites (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    gym_id     BIGINT NOT NULL REFERENCES gyms(id) ON DELETE CASCADE,
    code       TEXT NOT NULL UNIQUE,
    created_by BIGINT NOT NULL REFERENCES players(id),
    used_by    BIGINT REFERENCES players(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_gym_invites_gym ON gym_invites (gym_id);

-- ============ TOURNAMENTS ============

CREATE TABLE tournaments (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    season             INT NOT NULL UNIQUE,
    state              SMALLINT NOT NULL DEFAULT 0,
    reg_opens_at       TIMESTAMPTZ NOT NULL,
    reg_closes_at      TIMESTAMPTZ NOT NULL,
    bracket_size       SMALLINT,
    config             JSONB NOT NULL,
    engine_version     INT NOT NULL,
    champion_player_id BIGINT REFERENCES players(id),
    finished_at        TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_tournaments_state ON tournaments (state) WHERE state IN (0, 1, 2, 3);

CREATE TABLE registrations (
    tournament_id BIGINT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    player_id     BIGINT NOT NULL REFERENCES players(id),
    tactics       JSONB NOT NULL,
    seed_mmr      INT NOT NULL,
    seed_number   SMALLINT,
    registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tournament_id, player_id)
);
CREATE INDEX idx_registrations_player ON registrations (player_id, tournament_id DESC);

CREATE TABLE brackets (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tournament_id  BIGINT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    round          SMALLINT NOT NULL,
    match_slot     SMALLINT NOT NULL,
    player_a       BIGINT REFERENCES players(id),
    player_b       BIGINT REFERENCES players(id),
    winner_id      BIGINT REFERENCES players(id),
    is_bye         BOOLEAN NOT NULL DEFAULT false,
    is_title_fight BOOLEAN NOT NULL DEFAULT false,
    status         SMALLINT NOT NULL DEFAULT 0,
    fight_id       BIGINT,
    UNIQUE (tournament_id, round, match_slot)
);
CREATE INDEX idx_brackets_pending  ON brackets (tournament_id, round) WHERE status = 0;
CREATE INDEX idx_brackets_player   ON brackets (player_a);
CREATE INDEX idx_brackets_player_b ON brackets (player_b);

-- ============ FIGHTS ============

CREATE TABLE fights (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tournament_id    BIGINT REFERENCES tournaments(id),
    bracket_id       BIGINT REFERENCES brackets(id),
    fighter_a        BIGINT NOT NULL REFERENCES players(id),
    fighter_b        BIGINT NOT NULL REFERENCES players(id),
    stats_snapshot   JSONB NOT NULL,
    tactics_snapshot JSONB NOT NULL,
    engine_version   INT NOT NULL,
    engine_seed      BIGINT NOT NULL,
    result           JSONB,
    events_url       TEXT,
    simulated_at     TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_fights_fighter_a  ON fights (fighter_a, simulated_at DESC);
CREATE INDEX idx_fights_fighter_b  ON fights (fighter_b, simulated_at DESC);
CREATE INDEX idx_fights_tournament ON fights (tournament_id, bracket_id);
CREATE INDEX idx_fights_history ON fights (fighter_a, simulated_at DESC) INCLUDE (result);

CREATE TABLE elo_history (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id  BIGINT NOT NULL REFERENCES players(id),
    fight_id   BIGINT NOT NULL REFERENCES fights(id),
    delta      INT NOT NULL,
    mmr_before INT NOT NULL,
    mmr_after  INT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_elo_history_player ON elo_history (player_id, created_at DESC);

-- ============ ECONOMY ============

CREATE TABLE wallets (
    player_id     BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    soft_currency BIGINT NOT NULL DEFAULT 0 CHECK (soft_currency >= 0),
    hard_currency BIGINT NOT NULL DEFAULT 0 CHECK (hard_currency >= 0),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE currency_ledger (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id  BIGINT NOT NULL,
    currency   SMALLINT NOT NULL,
    delta      INT NOT NULL,
    reason     SMALLINT NOT NULL,   -- 1 win_reward, 2 daily_bonus, 3 gym_fee, 4 system_grant
    ref_id     BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ledger_player ON currency_ledger (player_id, created_at DESC);
CREATE INDEX idx_ledger_ref    ON currency_ledger (reason, ref_id);

-- ============ SERVICE ============

CREATE TABLE engine_versions (
    version      INT PRIMARY KEY,
    config       JSONB NOT NULL,
    activated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    active       BOOLEAN NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX idx_engine_active ON engine_versions (active) WHERE active;

CREATE TABLE scheduler_state (
    key       TEXT PRIMARY KEY,
    locked_by TEXT,
    locked_at TIMESTAMPTZ,
    payload   JSONB
);

CREATE TABLE audit_log (
    id         BIGINT GENERATED ALWAYS AS IDENTITY,
    actor      TEXT NOT NULL,
    action     TEXT NOT NULL,
    entity     TEXT NOT NULL,
    entity_id  BIGINT,
    detail     JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);
CREATE TABLE audit_log_default PARTITION OF audit_log DEFAULT;

-- ============ IDEMPOTENCY (tech-stack.md 2.4) ============

CREATE TABLE idempotency_keys (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id    BIGINT NOT NULL,
    endpoint     TEXT NOT NULL,
    idem_key     TEXT NOT NULL,
    status_code  INT NOT NULL,
    response     JSONB NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (player_id, endpoint, idem_key)
);
