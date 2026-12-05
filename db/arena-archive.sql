-- Arena lifetime tallies + match retention (lib/arenaTotals.ts,
-- lib/arenaArchive.ts, lib/matchRetention.ts).
--   arena_totals / arena_market_totals: lifetime counts per account, added in
--     the guarded UPDATE that settles a round (lib/match.ts settleIfDue), which
--     also sets matches.counted.
--   arena_archives + matches.archived1/2: order-dependent stats (streaks, best
--     round, recent outcomes) for seats older than the player's newest 10 /
--     last 32 days; rows are deleted once counted, archived and unreferenced.
-- Additive only (not `db:push`). Idempotent; apply with the direct connection
-- BEFORE deploying the code that reads these columns:
--   psql "$DATABASE_URL_UNPOOLED" -1 -f db/arena-archive.sql
-- then run it once more after the deploy: the backfill at the bottom only
-- picks up rows still uncounted (settled by the old code in between).
-- Then build the indexes: db/scaling-indexes.sql.

ALTER TABLE matches ADD COLUMN IF NOT EXISTS archived1 boolean NOT NULL DEFAULT false;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS archived2 boolean NOT NULL DEFAULT false;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS counted boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS arena_totals (
  user_id text PRIMARY KEY,
  played integer NOT NULL DEFAULT 0,
  won integer NOT NULL DEFAULT 0,
  tied integer NOT NULL DEFAULT 0,
  net integer NOT NULL DEFAULT 0,
  timer_seconds_total bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS arena_market_totals (
  user_id text NOT NULL,
  market text NOT NULL,
  right_calls integer NOT NULL DEFAULT 0,
  calls integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, market)
);

CREATE TABLE IF NOT EXISTS arena_archives (
  user_id text PRIMARY KEY,
  version integer NOT NULL DEFAULT 0,
  trailing_streak integer NOT NULL DEFAULT 0,
  longest_streak integer NOT NULL DEFAULT 0,
  best_profit double precision,
  best_market text,
  best_at timestamptz,
  recent text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Backfill: count every settled round not yet counted, once. Same rules as
-- lib/arenaTotals.ts (seatsFrom / addTotalsSql / addMarketTotalsSql).
WITH newly AS (
  UPDATE matches SET counted = true
  WHERE status = 'settled' AND NOT counted
  RETURNING player1_user_id, player2_user_id, winner, market, wager, timer_seconds, pulse_profit1, pulse_profit2
), seats AS (
  SELECT player1_user_id AS user_id, market, wager, timer_seconds, pulse_profit1 AS profit,
         winner = '1' AS won, winner = 'tie' AS tied
  FROM newly WHERE player1_user_id IS NOT NULL
  UNION ALL
  SELECT player2_user_id, market, wager, timer_seconds, pulse_profit2,
         winner = '2', winner = 'tie'
  FROM newly WHERE player2_user_id IS NOT NULL
), totals AS (
  INSERT INTO arena_totals AS t (user_id, played, won, tied, net, timer_seconds_total)
  SELECT user_id, count(*), count(*) FILTER (WHERE won), count(*) FILTER (WHERE tied),
         coalesce(sum(CASE WHEN won THEN wager WHEN tied THEN 0 ELSE -wager END), 0),
         coalesce(sum(timer_seconds), 0)
  FROM seats GROUP BY user_id
  ON CONFLICT (user_id) DO UPDATE SET
    played = t.played + excluded.played,
    won = t.won + excluded.won,
    tied = t.tied + excluded.tied,
    net = t.net + excluded.net,
    timer_seconds_total = t.timer_seconds_total + excluded.timer_seconds_total
  RETURNING 1
), market_totals AS (
  INSERT INTO arena_market_totals AS mt (user_id, market, right_calls, calls)
  SELECT user_id, market, count(*) FILTER (WHERE profit > 0), count(*) FILTER (WHERE profit <> 0)
  FROM seats GROUP BY user_id, market
  HAVING count(*) FILTER (WHERE profit <> 0) > 0
  ON CONFLICT (user_id, market) DO UPDATE SET
    right_calls = mt.right_calls + excluded.right_calls,
    calls = mt.calls + excluded.calls
  RETURNING 1
)
SELECT (SELECT count(*) FROM newly) AS rounds_counted;
