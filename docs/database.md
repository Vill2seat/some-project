# 3. Схема БД (PostgreSQL 15+)

Все решения по индексам и модели обоснованы. Дополнение к docs/tech-stack.md.

```sql
-- ============ ПОЛЬЗОВАТЕЛИ И ДОСТУП ============

CREATE TABLE users (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    external_id     TEXT,                          -- apple/google subject
    email           CITEXT UNIQUE,
    password_hash   TEXT,                          -- если email-регистрация
    status          SMALLINT NOT NULL DEFAULT 1,   -- 1 active, 0 banned, -1 deleted
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ
);
CREATE INDEX idx_users_external ON users (external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_users_status   ON users (status);

CREATE TABLE devices (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      BIGINT NOT NULL REFERENCES users(id),
    device_id    TEXT NOT NULL,                    -- client UUID + fingerprint hash
    platform     SMALLINT,                         -- 1 ios, 2 android
    first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, device_id)
);
-- детект мультиаккаунтов: все юзеры одного устройства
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

-- ============ ПЕРСОНАЖ И СТАТЫ ============

CREATE TABLE players (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id        BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    name           CITEXT NOT NULL,
    weight_class   SMALLINT NOT NULL,              -- 1..8, MVP: 1
    style          SMALLINT NOT NULL DEFAULT 1,    -- 1 striker, 2 wrestler, 3 balanced
    background     SMALLINT NOT NULL DEFAULT 7,    -- предыстория: 1 boxing, 2 wrestling, 3 muay_thai, 4 bjj, 5 sambo, 6 karate, 7 street
    traits         SMALLINT[] NOT NULL DEFAULT '{}', -- до 2 особенностей (docs/balance.md §4.1)
    age_months     INT NOT NULL DEFAULT 0,         -- возраст = 20 лет + age_months (тикает по сезонам, задаётся в v2)
    mmr            INT NOT NULL DEFAULT 1000,
    form           SMALLINT NOT NULL DEFAULT 100 CHECK (form BETWEEN 0 AND 100),
    belt_count     INT NOT NULL DEFAULT 0,
    current_champ  BOOLEAN NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- лидерборд по MMR (главный запрос игры)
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
    potential     JSONB NOT NULL,                  -- {"punch_power": 72, ...} — клиенту не отдаётся
    version       INT NOT NULL DEFAULT 1,          -- optimistic locking
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- история роста: для potential_factor и аналитики; партиции по дате
CREATE TABLE stat_history (
    id          BIGINT GENERATED ALWAYS AS IDENTITY,
    player_id   BIGINT NOT NULL,
    day         DATE NOT NULL,
    delta       JSONB NOT NULL,                    -- {"punch_power": 1.2, "endurance": 0.4}
    training_id SMALLINT,
    PRIMARY KEY (id, day)
) PARTITION BY RANGE (day);
CREATE INDEX idx_stat_history_player ON stat_history (player_id, day DESC);

-- ============ ТРЕНИРОВКИ (конфиг в БД, а не в коде) ============

CREATE TABLE trainings (
    id          SMALLINT PRIMARY KEY,
    name_i18n   JSONB NOT NULL,                    -- {"ru": "...", "en": "..."}
    intensity   SMALLINT NOT NULL,                 -- 10/25/45
    effects     JSONB NOT NULL,                    -- {"punch_power": 1.0, "endurance": 0.4}
    min_level   SMALLINT NOT NULL DEFAULT 0,
    enabled     BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE daily_actions (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id     BIGINT NOT NULL REFERENCES players(id),
    action_date   DATE NOT NULL,                   -- UTC-дата
    seq_in_day    SMALLINT NOT NULL DEFAULT 1,     -- номер действия за день (load-фактор травм)
    action_type   SMALLINT NOT NULL DEFAULT 1,     -- 1 training, 2 sparring
    training_id   SMALLINT NOT NULL REFERENCES trainings(id),
    fatigue_after SMALLINT NOT NULL,
    result        JSONB NOT NULL,                  -- фактические дельты
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    -- без UNIQUE: игровых лимитов нет (vision §1.2), ограничение — тело персонажа
);
CREATE INDEX idx_daily_actions_player_date ON daily_actions (player_id, action_date DESC);
CREATE INDEX idx_daily_actions_date ON daily_actions (action_date);

CREATE TABLE fatigue_state (
    player_id         BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    fatigue           SMALLINT NOT NULL DEFAULT 0 CHECK (fatigue BETWEEN 0 AND 100),
    skipped_days      SMALLINT NOT NULL DEFAULT 0,
    last_action       DATE,
    last_training_id  SMALLINT,                     -- для фактора монотонности (травмы)
    same_training_streak SMALLINT NOT NULL DEFAULT 0,
    sparring_dates    DATE[] NOT NULL DEFAULT '{}', -- история спаррингов: back_to_back-фактор риска (не лимит)
    injury_until      DATE,                         -- травма: daily action недоступен до даты
    injury_kind       SMALLINT                      -- 1 training, 2 sparring; тяжесть в injury_until
);

-- ============ ЗАЛЫ (MVP, базовая версия; расширение — v1.2) ============

CREATE TABLE gyms (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          CITEXT NOT NULL,
    owner_id      BIGINT NOT NULL REFERENCES players(id),
    spec          SMALLINT,                        -- NULL = универсальный; 1 boxing, 2 wrestling, 3 grappling, 4 ofp
    treasury      BIGINT NOT NULL DEFAULT 0,       -- мягкая валюта зала (на будущее: апгрейды)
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
-- игрок → его зал (проверка «в каком зале тренируюсь»)
CREATE UNIQUE INDEX idx_gym_members_player ON gym_members (player_id);
-- активность зала: игроки, ходившие сегодня (join с daily_actions по action_date)
CREATE INDEX idx_gym_members_gym ON gym_members (gym_id, role);

-- связь игрока с залом (добавляется после создания gyms)
ALTER TABLE players ADD COLUMN gym_id BIGINT REFERENCES gyms(id);

-- инвайт-коды залов: владелец генерирует код, новый участник вступает по коду
CREATE TABLE gym_invites (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    gym_id     BIGINT NOT NULL REFERENCES gyms(id) ON DELETE CASCADE,
    code       TEXT NOT NULL UNIQUE,
    created_by BIGINT NOT NULL REFERENCES players(id),
    used_by    BIGINT REFERENCES players(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_gym_invites_gym ON gym_invites (gym_id);


-- ============ ТУРНИРЫ ============

CREATE TABLE tournaments (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    season             INT NOT NULL UNIQUE,
    state              SMALLINT NOT NULL DEFAULT 0, -- 0 pending,1 registration,2 locked,3 running,4 finished,5 cancelled
    reg_opens_at       TIMESTAMPTZ NOT NULL,
    reg_closes_at      TIMESTAMPTZ NOT NULL,
    bracket_size       SMALLINT,                   -- 16/32/64/128, фиксируется при закрытии регистрации
    config             JSONB NOT NULL,             -- снапшот engine_config
    engine_version     INT NOT NULL,
    champion_player_id BIGINT REFERENCES players(id),
    finished_at        TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_tournaments_state ON tournaments (state) WHERE state IN (0, 1, 2, 3);

CREATE TABLE registrations (
    tournament_id BIGINT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    player_id     BIGINT NOT NULL REFERENCES players(id),
    tactics       JSONB NOT NULL,                  -- тактика на турнир (снапшот)
    seed_mmr      INT NOT NULL,
    seed_number   SMALLINT,                        -- присваивается при генерации сетки
    registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tournament_id, player_id)
);
CREATE INDEX idx_registrations_player ON registrations (player_id, tournament_id DESC);

CREATE TABLE brackets (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tournament_id  BIGINT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    round          SMALLINT NOT NULL,              -- 1..7
    match_slot     SMALLINT NOT NULL,              -- позиция в раунде, 0..63
    player_a       BIGINT REFERENCES players(id),  -- NULL = TBD или BYE
    player_b       BIGINT REFERENCES players(id),
    winner_id      BIGINT REFERENCES players(id),
    is_bye         BOOLEAN NOT NULL DEFAULT false, -- fallback: слот без участника (боты-заполнители исчерпаны)
    is_title_fight BOOLEAN NOT NULL DEFAULT false, -- чемпион защищает пояс
    status         SMALLINT NOT NULL DEFAULT 0,    -- 0 pending, 1 simulated, 2 walkover
    fight_id       BIGINT,
    UNIQUE (tournament_id, round, match_slot)
);
CREATE INDEX idx_brackets_pending  ON brackets (tournament_id, round) WHERE status = 0;
CREATE INDEX idx_brackets_player   ON brackets (player_a);
CREATE INDEX idx_brackets_player_b ON brackets (player_b);

-- ============ БОИ ============

CREATE TABLE fights (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tournament_id    BIGINT REFERENCES tournaments(id),
    bracket_id       BIGINT REFERENCES brackets(id),
    fighter_a        BIGINT NOT NULL REFERENCES players(id),
    fighter_b        BIGINT NOT NULL REFERENCES players(id),
    stats_snapshot   JSONB NOT NULL,               -- статы на момент боя (реплей не зависит от будущего роста)
    tactics_snapshot JSONB NOT NULL,
    engine_version   INT NOT NULL,
    engine_seed      BIGINT NOT NULL,
    result           JSONB,                        -- {method, winner, rounds, hp_a, hp_b, st_a, st_b} — vitals кумулятивные, шкала 0..100
    events_url       TEXT,                         -- полный лог событий в S3
    simulated_at     TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_fights_fighter_a  ON fights (fighter_a, simulated_at DESC);
CREATE INDEX idx_fights_fighter_b  ON fights (fighter_b, simulated_at DESC);
CREATE INDEX idx_fights_tournament ON fights (tournament_id, bracket_id);
-- история боёв игрока («карьера») — covering index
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

-- ============ ЭКОНОМИКА (сразу, чтобы не мигрировать потом) ============

CREATE TABLE wallets (
    player_id     BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    soft_currency BIGINT NOT NULL DEFAULT 0 CHECK (soft_currency >= 0),
    hard_currency BIGINT NOT NULL DEFAULT 0 CHECK (hard_currency >= 0),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE currency_ledger (                     -- append-only, источник истины
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id  BIGINT NOT NULL,
    currency   SMALLINT NOT NULL,                    -- 1 soft, 2 hard
    delta      INT NOT NULL,
    reason     SMALLINT NOT NULL,                    -- 1 win_reward, 2 daily_bonus, 3 gym_fee, 4 system_grant
    ref_id     BIGINT,                               -- fight_id / order_id
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ledger_player ON currency_ledger (player_id, created_at DESC);
CREATE INDEX idx_ledger_ref    ON currency_ledger (reason, ref_id);

-- ============ СЛУЖЕБНОЕ ============

CREATE TABLE engine_versions (
    version      INT PRIMARY KEY,
    config       JSONB NOT NULL,       -- все калибровочные константы движка
    activated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    active       BOOLEAN NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX idx_engine_active ON engine_versions (active) WHERE active;

CREATE TABLE scheduler_state (                     -- distributed lock фаз турнира
    key       TEXT PRIMARY KEY,
    locked_by TEXT,                                -- worker instance id
    locked_at TIMESTAMPTZ,
    payload   JSONB
);

CREATE TABLE audit_log (
    id         BIGINT GENERATED ALWAYS AS IDENTITY,
    actor      TEXT NOT NULL,                      -- 'system' | 'admin:<id>' | user id
    action     TEXT NOT NULL,
    entity     TEXT NOT NULL,
    entity_id  BIGINT,
    detail     JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

-- сохранённые ответы daily-action: повтор с тем же Idempotency-Key
-- возвращает сохранённый ответ, гонка закрывается SELECT FOR UPDATE на игрока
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

-- ============ ЭТАП 2: УВЕДОМЛЕНИЯ И ТИТУЛЫ ============

-- функциональные in-app уведомления (tech-stack 2.6): только факты фаз и
-- результатов, никаких пушей-напоминаний (vision §1.2)
CREATE TABLE notifications (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type       TEXT NOT NULL,             -- fight_result, bracket_created, champion, tournament_finished
    payload    JSONB NOT NULL,
    read_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications (user_id, created_at DESC);

-- пояс по сезонам + зал славы (vision 1.3):defense-счётчик и архив чемпионов
CREATE TABLE championships (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id  BIGINT NOT NULL REFERENCES players(id),
    season     INT NOT NULL,
    defenses   INT NOT NULL DEFAULT 0,     -- успешные защиты титула
    won_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (season)
);
CREATE INDEX idx_championships_player ON championships (player_id);
```

Примечания этапа 2 к таблицам выше: `players.user_id` стал nullable и
добавлен `players.is_bot BOOLEAN NOT NULL DEFAULT false` — боты-заполнители
сетки (vision 1.3) — игроки без аккаунтов. `engine_versions` сидируется кодом
(engineConfigService при старте создаёт активную версию 1 = конфиг
packages/engine), поэтому конфиг в БД всегда зеркалит реальный пакет движка.

## Ключевые решения

- `daily_actions` без UNIQUE: игровых лимитов на действия нет (vision §1.2) —
  ограничение задаётся телом персонажа через усталость и травмы. От скриптовой
  защиты — технический cooldown между действиями, не игровое правило.
  `seq_in_day` нужен движку травм для load-фактора.
- `stat_history`, `audit_log` партиционированы по дате: старые партиции
  архивируются без VACUUM-боли.
- `fights.stats_snapshot + engine_version + engine_seed` — любой бой
  воспроизводим десятилетия спустя; движок меняется — старые бои не
  переигрываются задним числом.
- `brackets`: отдельные индексы на `player_a` и `player_b` — PostgreSQL не
  использует один btree для обеих колонок в OR-запросах.
- `engine_versions.active UNIQUE partial` — активная версия конфига ровно одна.
  Правило версионирования движка: **аддитивные опциональные поля конфига не
  меняют версию** (движок имеет дефолты), **смена семантики существующих
  полей или формул — новая версия**. Старые бои никогда не переигрываются:
  `stats_snapshot + engine_version + engine_seed` фиксируют результат навсегда.
- `player_stats.potential` и числовые статы **не отдаются клиенту вообще**
  (vision §1.2): API маппит их в качественные дескрипторы на сервере. Клиенту
  доступны только результаты и статистика боёв, рейтинг, рекорды.
- `wallets` — кэш, `currency_ledger` — истина; баланс всегда можно сверить.
- Виталы (hp/stamina) в wire-контракте — кумулятивные, шкала 0..100 — и в
  событиях лога, и в `fights.result`. Клиент конвертирует 0..100 → 0..1 в
  одной точке (`mappers.dart`), сервер никаких других единиц не отдаёт.
- `gyms`/`gym_members` — MVP (базовая версия: создание, инвайты, бонус по
  активности, специализация). `players.gym_id` добавляется ALTER'ом после
  `gyms` (прямой forward-reference в CREATE не сделать).
