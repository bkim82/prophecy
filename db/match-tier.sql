-- `matches.tier` (db/schema.ts): the host's rank tier, so Pulse matchmaking
-- only pairs equal tiers. Additive only (not `db:push`). Idempotent; apply with
-- the direct connection, e.g. `psql "$DATABASE_URL_UNPOOLED" -1 -f db/match-tier.sql`.

ALTER TABLE matches ADD COLUMN IF NOT EXISTS tier text;
