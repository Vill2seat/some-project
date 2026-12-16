-- Audit fix: tactics are chosen strictly once per tournament
-- (docs/vision.md). The registrations row is pre-filled with DEFAULT_TACTICS
-- at registration, so a plain tactics column cannot distinguish "player
-- chose" from "default pre-fill" — this flag marks the explicit choice.

ALTER TABLE registrations ADD COLUMN tactics_set BOOLEAN NOT NULL DEFAULT false;
