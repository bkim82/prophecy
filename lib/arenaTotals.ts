import { eq, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { arenaMarketTotals, arenaTotals } from "@/db/schema";

// Lifetime Arena counts per account (`arena_totals`, `arena_market_totals`).
// lib/match.ts settleIfDue adds a round's two seats in the same guarded
// UPDATE that settles it (and sets `matches.counted`), so a round counts
// exactly once, even when polls race — and reads are one primary-key lookup
// instead of a scan over the player's matches. db/arena-archive.sql backfills
// rounds settled before this existed with the same SQL.

/** One row per seat of the settled rows in `source` (a CTE name), with what the tallies need. */
export const seatsFrom = (source: SQL) => sql`
  SELECT player1_user_id AS user_id, market, wager, timer_seconds, pulse_profit1 AS profit,
         winner = '1' AS won, winner = 'tie' AS tied
  FROM ${source} WHERE player1_user_id IS NOT NULL
  UNION ALL
  SELECT player2_user_id, market, wager, timer_seconds, pulse_profit2,
         winner = '2', winner = 'tie'
  FROM ${source} WHERE player2_user_id IS NOT NULL`;

/**
 * Adds `seats` (a CTE of seatsFrom rows) to `arena_totals`, with
 * lib/match.ts matchRecordFor's rules: won/tied by `winner`, anything else
 * lost; net = +wager won, −wager lost, 0 tie.
 */
export const addTotalsSql = (seats: SQL) => sql`
  INSERT INTO arena_totals AS t (user_id, played, won, tied, net, timer_seconds_total)
  SELECT user_id, count(*), count(*) FILTER (WHERE won), count(*) FILTER (WHERE tied),
         coalesce(sum(CASE WHEN won THEN wager WHEN tied THEN 0 ELSE -wager END), 0),
         coalesce(sum(timer_seconds), 0)
  FROM ${seats} GROUP BY user_id
  ON CONFLICT (user_id) DO UPDATE SET
    played = t.played + excluded.played,
    won = t.won + excluded.won,
    tied = t.tied + excluded.tied,
    net = t.net + excluded.net,
    timer_seconds_total = t.timer_seconds_total + excluded.timer_seconds_total
  RETURNING 1 AS one`;

/** Adds `seats` to `arena_market_totals`: a call = non-zero round P&L, right = positive. */
export const addMarketTotalsSql = (seats: SQL) => sql`
  INSERT INTO arena_market_totals AS mt (user_id, market, right_calls, calls)
  SELECT user_id, market, count(*) FILTER (WHERE profit > 0), count(*) FILTER (WHERE profit <> 0)
  FROM ${seats} GROUP BY user_id, market
  HAVING count(*) FILTER (WHERE profit <> 0) > 0
  ON CONFLICT (user_id, market) DO UPDATE SET
    right_calls = mt.right_calls + excluded.right_calls,
    calls = mt.calls + excluded.calls
  RETURNING 1 AS one`;

export type ArenaTotals = { played: number; won: number; tied: number; net: number; timerSecondsTotal: number };

const NO_TOTALS: ArenaTotals = { played: 0, won: 0, tied: 0, net: 0, timerSecondsTotal: 0 };

/** A player's lifetime counts; zeros before their first settled round. */
export async function totalsFor(userId: string): Promise<ArenaTotals> {
  const [row] = await getDb().select().from(arenaTotals).where(eq(arenaTotals.userId, userId));
  return row ? { played: row.played, won: row.won, tied: row.tied, net: row.net, timerSecondsTotal: Number(row.timerSecondsTotal) } : NO_TOTALS;
}

/** A player's per-market calls and right calls. */
export async function marketTotalsFor(userId: string): Promise<{ market: string; right: number; calls: number }[]> {
  return getDb()
    .select({ market: arenaMarketTotals.market, right: arenaMarketTotals.rightCalls, calls: arenaMarketTotals.calls })
    .from(arenaMarketTotals)
    .where(eq(arenaMarketTotals.userId, userId));
}
