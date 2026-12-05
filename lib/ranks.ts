import { desc, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { matches, users } from "@/db/schema";
import { RECENT_MATCHES, TIER_REQUIREMENTS, VIEWER_RANK, rankLabel, type TierStanding } from "@/app/lib/rank";
import { archiveFor } from "@/lib/arenaArchive";
import { liveFor, matchRecordFor, playedAtSql } from "@/lib/match";

// Rank reads. Points = the account's current Ember balance (users.balance), so
// anything that moves Embers — Arena payouts, 24h Portfolio, stakes reserved
// for a round in progress — moves rank with it. Nothing extra is stored.
// Accounts without a `users` row (house bots, never-ensured accounts) and
// signed-out viewers read as VIEWER_RANK.

/**
 * % of the last RECENT_MATCHES settled Arena rounds won (ties count as not won):
 * the newest unarchived rows, then the archive's newest outcomes
 * (lib/arenaArchive.ts) when the rows alone don't reach RECENT_MATCHES.
 */
async function recentWinRate(userId: string): Promise<number> {
  const [rows, archive] = await Promise.all([
    getDb()
      .select({ winner: matches.winner, player1UserId: matches.player1UserId })
      .from(matches)
      .where(liveFor(userId))
      .orderBy(desc(playedAtSql), desc(matches.id))
      .limit(RECENT_MATCHES),
    archiveFor(userId),
  ]);
  const outcomes = [
    ...rows.map((row) => (row.winner === (row.player1UserId === userId ? "1" : "2") ? "W" : "L")),
    ...archive.recent,
  ].slice(0, RECENT_MATCHES);
  const won = outcomes.filter((outcome) => outcome === "W").length;
  return outcomes.length === 0 ? 0 : (won / outcomes.length) * 100;
}

// The fewest points at which any tier checks a "top X%" standing; null when none
// does (RANK_EXTRA_REQUIREMENTS off). Below it, place never changes the tier.
const TOP_PCT_FROM = Object.values(TIER_REQUIREMENTS).reduce<number | null>(
  (low, req) => (req.topPct === undefined ? low : Math.min(low ?? Infinity, req.minPoints)),
  null,
);

/**
 * Standings for `userIds` that have a `users` row: balances by primary key.
 * topPct (place ÷ all accounts × 100 by balance — the richest of 100 is exactly
 * top 1%, a lone account 100%) is only computed where a tier checks it
 * (≥ TOP_PCT_FROM points): place = 1 + accounts with a higher balance, an
 * index-only count on `users_balance_idx`. Everyone else reads topPct 100,
 * which no points-only tier looks at. Career rounds and recent win rate are
 * only read for Diamond/Oracle candidates, and never while
 * RANK_EXTRA_REQUIREMENTS is off.
 */
export async function standingsFor(userIds: string[]): Promise<Map<string, TierStanding>> {
  if (userIds.length === 0) return new Map();
  const db = getDb();
  const ranked = TOP_PCT_FROM !== null;
  const rows = await db
    .select({
      userId: users.id,
      points: users.balance,
      place: ranked
        ? // Spelled out: drizzle leaves single-table columns unqualified, which inside the
          // subquery would bind to `above` and compare each row with itself.
          sql<number | null>`CASE WHEN "users".balance >= ${TOP_PCT_FROM} THEN (SELECT count(*) FROM users AS above WHERE above.balance > "users".balance) + 1 END`
        : sql<number | null>`NULL`,
    })
    .from(users)
    .where(inArray(users.id, [...new Set(userIds)]));
  const total = ranked && rows.some((row) => row.place !== null) ? Number((await db.select({ n: sql<number>`count(*)` }).from(users))[0]?.n ?? 0) : 0;
  const { diamond, oracle } = TIER_REQUIREMENTS;
  return new Map(
    await Promise.all(
      rows.map(async (row): Promise<[string, TierStanding]> => {
        const topPct = row.place !== null && total > 0 ? (Number(row.place) / total) * 100 : 100;
        const diamondCandidate =
          diamond.minMatches !== undefined && row.points >= diamond.minPoints && topPct <= (diamond.topPct ?? 100);
        const matches = diamondCandidate ? (await matchRecordFor(row.userId)).played : 0;
        const oracleCandidate =
          oracle.minRecentWinRate !== undefined &&
          row.points >= oracle.minPoints &&
          topPct <= (oracle.topPct ?? 100) &&
          matches >= (oracle.minMatches ?? 0);
        return [
          row.userId,
          { points: row.points, topPct, matches, recentWinRate: oracleCandidate ? await recentWinRate(row.userId) : 0 },
        ];
      }),
    ),
  );
}

export type RankSubject = { userId: string | null | undefined };

/**
 * Rank labels keyed by user id: the balance standing, else VIEWER_RANK.
 */
export async function ranksFor(subjects: RankSubject[]): Promise<Map<string, string>> {
  const ids = subjects.flatMap((s) => (s.userId ? [s.userId] : []));
  const standings = await standingsFor(ids).catch((error) => {
    console.error("ranks unavailable", error);
    return new Map<string, TierStanding>();
  });
  const out = new Map<string, string>();
  for (const { userId } of subjects) {
    if (!userId) continue;
    const standing = standings.get(userId);
    out.set(userId, standing ? rankLabel(standing) : VIEWER_RANK);
  }
  return out;
}

/** One account's rank (see ranksFor); no account → VIEWER_RANK. */
export async function rankFor(userId: string | null | undefined): Promise<string> {
  if (!userId) return VIEWER_RANK;
  return (await ranksFor([{ userId }])).get(userId) ?? VIEWER_RANK;
}
