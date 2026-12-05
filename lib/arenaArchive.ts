import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { arenaArchives } from "@/db/schema";
import { RECENT_MATCHES } from "@/app/lib/rank";

// The order-dependent Arena stats for a player's archived seats
// (`arena_archives`, written by lib/matchRetention.ts): win streaks, the best
// round, the newest outcomes. Additive counts (record, net, accuracy, round
// time) don't need this — they're tallied at settlement (`arena_totals`,
// lib/arenaTotals.ts). Archived seats are always the player's oldest (a
// prefix in played order), so these continue straight into the player's
// unarchived rows (lib/match.ts liveFor).

export type ArenaArchive = {
  version: number;
  /** Consecutive wins at the end of the archived rounds (a tie or loss resets). */
  trailingStreak: number;
  longestStreak: number;
  /** Best round P&L with a recorded P&L; earliest wins ties. */
  bestProfit: number | null;
  bestMarket: string | null;
  /** The best round's `created_at` (lib/activity.ts dates it by that). */
  bestAt: Date | null;
  /** Newest archived outcomes first, "W" | "L" | "T", ≤ RECENT_MATCHES chars. */
  recent: string;
};

export const EMPTY_ARCHIVE: ArenaArchive = {
  version: 0,
  trailingStreak: 0,
  longestStreak: 0,
  bestProfit: null,
  bestMarket: null,
  bestAt: null,
  recent: "",
};

/** The columns of a settled match a fold reads. */
export type FoldRound = {
  player1UserId: string | null;
  winner: string | null;
  pulseProfit1: number | null;
  pulseProfit2: number | null;
  market: string;
  createdAt: Date;
};

/**
 * Folds `rounds` (one player's settled rounds, oldest first, all newer than
 * anything already archived) into `archive`, with the same rules as the live
 * reads: lib/activity.ts (streak, best round) and lib/ranks.ts recentWinRate
 * (ties count as not won).
 */
export function foldRounds(archive: ArenaArchive, rounds: FoldRound[], userId: string): ArenaArchive {
  const next: ArenaArchive = { ...archive };
  let recent = "";
  for (const round of rounds) {
    const role = round.player1UserId === userId ? "1" : "2";
    const profit = role === "1" ? round.pulseProfit1 : round.pulseProfit2;
    const won = round.winner === role;
    const tied = round.winner === "tie";
    next.trailingStreak = won ? next.trailingStreak + 1 : 0;
    next.longestStreak = Math.max(next.longestStreak, next.trailingStreak);
    if (profit !== null && (next.bestProfit === null || profit > next.bestProfit)) {
      next.bestProfit = profit;
      next.bestMarket = round.market;
      next.bestAt = round.createdAt;
    }
    recent = (won ? "W" : tied ? "T" : "L") + recent;
  }
  next.recent = (recent + archive.recent).slice(0, RECENT_MATCHES);
  return next;
}

/** A player's archive, or EMPTY_ARCHIVE when nothing of theirs has been archived. */
export async function archiveFor(userId: string): Promise<ArenaArchive> {
  const [row] = await getDb().select().from(arenaArchives).where(eq(arenaArchives.userId, userId));
  if (!row) return EMPTY_ARCHIVE;
  return {
    version: row.version,
    trailingStreak: row.trailingStreak,
    longestStreak: row.longestStreak,
    bestProfit: row.bestProfit,
    bestMarket: row.bestMarket,
    bestAt: row.bestAt,
    recent: row.recent,
  };
}
