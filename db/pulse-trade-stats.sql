-- `users.pulse_positions` / `pulse_leverage_total` / `pulse_shorts`
-- (db/schema.ts): running totals over every Pulse position a user opens
-- (count, summed leverage, shorts) — no per-trade rows. Average leverage =
-- total ÷ positions. Bumped by lib/match.ts updateMatchCountingTrade in the
-- same statement as the guarded match UPDATE. Feeds the profile's average
-- leverage and archetype (lib/activity.ts). Additive only (not `db:push`).
-- Idempotent; apply with the direct connection, e.g.
-- `psql "$DATABASE_URL_UNPOOLED" -1 -f db/pulse-trade-stats.sql`.

ALTER TABLE users ADD COLUMN IF NOT EXISTS pulse_positions integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pulse_leverage_total bigint NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pulse_shorts integer NOT NULL DEFAULT 0;
