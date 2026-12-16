-- Stage 2 (docs/roadmap.md): Fight Engine + Tournament.
-- Deviations from docs/database.md (reported to the lead):
--   * notifications table (docs/tech-stack.md 2.6 — functional in-app
--     notifications; no table was specified in database.md).
--   * championships table (vision 1.3 "пояс и слава": belt per season,
--     defense counter; tournaments.champion_player_id alone cannot track
--     defenses or hall of fame).
--   * players.user_id becomes nullable + is_bot flag: tournament filler
--     bots (docs/vision.md 1.3 "боты-заполнители") are players without
--     user accounts.
--   * engine_versions seeding is done in code (engineConfigService ensures
--     an active version 1 = packages/engine DEFAULT_ENGINE_CONFIG on boot),
--     so the DB config always mirrors the real engine package.

ALTER TABLE players ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE players ADD COLUMN is_bot BOOLEAN NOT NULL DEFAULT false;

-- ============ NOTIFICATIONS (functional only, tech-stack 2.6) ============

CREATE TABLE notifications (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type       TEXT NOT NULL,             -- fight_result, next_opponent, champion, tournament_phase, injury_over
    payload    JSONB NOT NULL,
    read_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications (user_id, created_at DESC);

-- ============ CHAMPIONSHIPS (belt / hall of fame, vision 1.3) ============

CREATE TABLE championships (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    player_id  BIGINT NOT NULL REFERENCES players(id),
    season     INT NOT NULL,
    defenses   INT NOT NULL DEFAULT 0,     -- successful title defenses
    won_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (season)
);
CREATE INDEX idx_championships_player ON championships (player_id);
