-- Indexes for every hot read that filtered on a non-key column (mirrored in
-- db/schema.ts). CONCURRENTLY so building them never blocks live writes —
-- which means NOT inside a transaction: apply WITHOUT -1, after
-- db/arena-archive.sql:
--   psql "$DATABASE_URL_UNPOOLED" -f db/scaling-indexes.sql
-- Idempotent. If a build is interrupted it leaves an INVALID index: drop it
-- and re-run.

-- matches: a player's settled rounds by played time — history, P&L chart,
-- recent win rate, retention (lib/match.ts settledFor/liveFor). One per seat;
-- the planner combines them with a BitmapOr.
CREATE INDEX CONCURRENTLY IF NOT EXISTS matches_p1_settled_idx
  ON matches (player1_user_id, (coalesce(round_start_at, created_at))) WHERE status = 'settled';
CREATE INDEX CONCURRENTLY IF NOT EXISTS matches_p2_settled_idx
  ON matches (player2_user_id, (coalesce(round_start_at, created_at))) WHERE status = 'settled';
-- matches: windowed boards — sidebar 24h/7d leaders and profitable calls,
-- lobby recent wins (lib/sidebar.ts, lib/arenaLobby.ts).
CREATE INDEX CONCURRENTLY IF NOT EXISTS matches_settled_played_idx
  ON matches ((coalesce(round_start_at, created_at))) WHERE status = 'settled';
-- matches: unsettled rounds — lobby list, matchmaking, live rounds, bot slots,
-- invites. A small, hot set.
CREATE INDEX CONCURRENTLY IF NOT EXISTS matches_unsettled_idx
  ON matches (status, market, mode, wager, timer_seconds) WHERE status IN ('open', 'predict', 'countdown');

-- Lifetime all-time board, top N by net (lib/sidebar.ts allTimeRecords).
CREATE INDEX CONCURRENTLY IF NOT EXISTS arena_totals_net_idx ON arena_totals (net DESC);

-- Rank standing: place = 1 + accounts with a higher balance (lib/ranks.ts).
CREATE INDEX CONCURRENTLY IF NOT EXISTS users_balance_idx ON users (balance DESC);

-- Retention's payout check (lib/matchRetention.ts) and payout lookups.
CREATE INDEX CONCURRENTLY IF NOT EXISTS match_payouts_match_idx ON match_payouts (match_id);

-- Challenges: sent / received lists, and retention's reference check.
CREATE INDEX CONCURRENTLY IF NOT EXISTS challenges_challenger_status_idx ON challenges (challenger_id, status);
CREATE INDEX CONCURRENTLY IF NOT EXISTS challenges_target_status_idx ON challenges (target_user_id, status);
CREATE INDEX CONCURRENTLY IF NOT EXISTS challenges_match_idx ON challenges (match_id) WHERE match_id IS NOT NULL;

-- Rematches: retention's reference check on the new round.
CREATE INDEX CONCURRENTLY IF NOT EXISTS rematches_next_match_idx ON rematches (next_match_id) WHERE next_match_id IS NOT NULL;

-- 24h Portfolio: a user's positions / sessions, a session's positions, and the
-- sidebar's closed-in-window profitable calls.
CREATE INDEX CONCURRENTLY IF NOT EXISTS positions_user_status_idx ON positions (user_id, status);
CREATE INDEX CONCURRENTLY IF NOT EXISTS positions_session_idx ON positions (session_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS positions_closed_at_idx ON positions (closed_at) WHERE status = 'closed';
CREATE INDEX CONCURRENTLY IF NOT EXISTS portfolio_sessions_user_status_idx ON portfolio_sessions (user_id, status);

-- Who's online (lib/arenaLobby.ts): last_seen_at within ONLINE_WINDOW.
CREATE INDEX CONCURRENTLY IF NOT EXISTS presence_last_seen_idx ON presence (last_seen_at);
