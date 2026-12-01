-- `matches.ladder` (db/schema.ts): the host's ladder position (app/lib/rank.ts
-- ladderPosition), so Pulse matchmaking pairs nearby divisions across tiers
-- (high Bronze ↔ low Silver). Additive only (not `db:push`). Idempotent; apply
-- with the direct connection, e.g.
-- `psql "$DATABASE_URL_UNPOOLED" -1 -f db/match-ladder.sql`.

ALTER TABLE matches ADD COLUMN IF NOT EXISTS ladder integer;
