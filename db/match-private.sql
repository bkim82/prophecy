-- `matches.is_private` (db/schema.ts): an invite-only lobby opened from the
-- Arena's Public/Private toggle — no wager, never matchmade, listed or given a
-- house bot. Additive only (not `db:push`). Idempotent; apply with the direct
-- connection, e.g. `psql "$DATABASE_URL_UNPOOLED" -1 -f db/match-private.sql`.

ALTER TABLE matches ADD COLUMN IF NOT EXISTS is_private boolean NOT NULL DEFAULT false;
