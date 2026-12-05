import { and, asc, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { arenaArchives, matches } from "@/db/schema";
import { archiveFor, foldRounds } from "@/lib/arenaArchive";
import { PNL_SERIES_DAYS, liveFor, playedAtSql, type MatchRow } from "@/lib/match";

// Match retention. Each player keeps, as `matches` rows, their newest
// ARCHIVE_KEEP settled rounds plus every round played in the last
// ARCHIVE_AFTER_DAYS (the profile P&L chart reads 30 days, the sidebar boards
// 7). Counts were already tallied at settlement (lib/arenaTotals.ts); older
// seats fold their order-dependent stats into `arena_archives`
// (lib/arenaArchive.ts), so no stat moves. A row is deleted once it's counted,
// both seats are folded, it's paid out, and nothing points at it (a pin, a
// post's trade ref, a challenge, a rematch). Runs after a settled poll
// (app/api/match/[id]/route.ts).

export const ARCHIVE_KEEP = 10;
// Two days past the chart's 30D range: rounds last minutes, so nothing a window reads is ever archived.
export const ARCHIVE_AFTER_DAYS = PNL_SERIES_DAYS + 2;
// Caps one fold's work; anything left goes on the next settled round.
const BATCH = 200;

/**
 * Folds `userId`'s seats outside their newest ARCHIVE_KEEP (by played time)
 * and older than ARCHIVE_AFTER_DAYS, oldest first. The candidates are always a
 * prefix of the player's history: anything settled later was played later.
 * The fold commits only if the archive's `version` is unchanged, in one
 * statement with the seat marks, so a concurrent fold can't double-count;
 * the loser just leaves its rounds for next time.
 */
export async function archiveOldMatches(userId: string): Promise<number> {
  const db = getDb();
  await db.insert(arenaArchives).values({ userId }).onConflictDoNothing();
  const archive = await archiveFor(userId);
  // The player's ARCHIVE_KEEP-th newest round; only rounds strictly before it qualify.
  const keepFrom = sql`(
    SELECT coalesce(k.round_start_at, k.created_at), k.id FROM ${matches} k
    WHERE k.status = 'settled' AND (k.player1_user_id = ${userId} OR k.player2_user_id = ${userId})
    ORDER BY 1 DESC, 2 DESC OFFSET ${ARCHIVE_KEEP - 1} LIMIT 1
  )`;
  const rounds: MatchRow[] = await db
    .select()
    .from(matches)
    .where(
      and(
        liveFor(userId),
        sql`(${playedAtSql}, ${matches.id}) < ${keepFrom}`,
        sql`${playedAtSql} < now() - make_interval(days => ${ARCHIVE_AFTER_DAYS})`,
      ),
    )
    .orderBy(asc(playedAtSql), asc(matches.id))
    .limit(BATCH);
  if (rounds.length === 0) return 0;

  const next = foldRounds(archive, rounds, userId);
  const ids = sql.join(rounds.map((round) => sql`${round.id}`), sql`, `);
  await db.execute(sql`
    WITH bumped AS (
      UPDATE ${arenaArchives} SET
        version = version + 1,
        trailing_streak = ${next.trailingStreak},
        longest_streak = ${next.longestStreak},
        best_profit = ${next.bestProfit},
        best_market = ${next.bestMarket},
        best_at = ${next.bestAt ? next.bestAt.toISOString() : null}::timestamptz,
        recent = ${next.recent},
        updated_at = now()
      WHERE user_id = ${userId} AND version = ${archive.version}
      RETURNING user_id
    )
    UPDATE ${matches} SET
      archived1 = archived1 OR coalesce(player1_user_id = ${userId}, false),
      archived2 = archived2 OR coalesce(player2_user_id = ${userId}, false)
    WHERE id IN (${ids}) AND EXISTS (SELECT 1 FROM bumped)
  `);
  return rounds.length;
}

/**
 * Deletes `userId`'s settled rows that are counted, have every seat archived,
 * are paid out and unreferenced. Pins and trade refs can only name the
 * player's own rounds (app/profile/actions.ts, lib/posts.ts check ownership),
 * so those checks look only at the two seats' rows — primary key and
 * `posts_author_created_at_idx` — never a table scan.
 */
export async function deleteArchivedMatches(userId: string): Promise<void> {
  await getDb().execute(sql`
    DELETE FROM matches m
    WHERE m.status = 'settled'
      AND (m.player1_user_id = ${userId} OR m.player2_user_id = ${userId})
      AND m.counted
      AND (m.archived1 OR m.player1_user_id IS NULL)
      AND (m.archived2 OR m.player2_user_id IS NULL)
      AND EXISTS (SELECT 1 FROM match_payouts p WHERE p.match_id = m.id)
      AND NOT EXISTS (
        SELECT 1 FROM profiles pr
        WHERE pr.user_id IN (m.player1_user_id, m.player2_user_id) AND pr.pinned_matches @> jsonb_build_array(m.id)
      )
      AND NOT EXISTS (
        SELECT 1 FROM posts po
        WHERE po.author_id IN (m.player1_user_id, m.player2_user_id) AND po.trade_ref = 'arena:' || m.id
      )
      AND NOT EXISTS (SELECT 1 FROM challenges c WHERE c.match_id = m.id)
      AND NOT EXISTS (SELECT 1 FROM rematches r WHERE r.match_id = m.id)
      AND NOT EXISTS (SELECT 1 FROM rematches r WHERE r.next_match_id = m.id)
  `);
}

/** Archives, then prunes, for both seats of a settled match. Failures are logged, never thrown. */
export async function retainMatchesAfter(row: MatchRow): Promise<void> {
  const players = [...new Set([row.player1UserId, row.player2UserId].filter((id): id is string => id !== null))];
  await Promise.all(
    players.map(async (userId) => {
      try {
        await archiveOldMatches(userId);
        await deleteArchivedMatches(userId);
      } catch (error) {
        console.error("match retention failed", error);
      }
    }),
  );
}
