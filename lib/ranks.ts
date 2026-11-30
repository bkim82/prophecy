import { inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { RECENT_MATCHES, TIER_REQUIREMENTS, VIEWER_RANK, rankLabel, rankOverride, type TierStanding } from "@/app/lib/rank";
import { matchRecordFor, settledMatchesFor } from "@/lib/match";

// Rank reads. Points = the account's current Ember balance (users.balance), so
// anything that moves Embers — Arena payouts, 24h Portfolio, stakes reserved
// for a round in progress — moves rank with it. Nothing extra is stored.
// Accounts without a `users` row (house bots, never-ensured accounts) and
// signed-out viewers read as VIEWER_RANK.

/** % of the last RECENT_MATCHES settled Arena rounds won (ties count as not won). */
async function recentWinRate(userId: string): Promise<number> {
  const rows = await settledMatchesFor(userId, RECENT_MATCHES);
  const won = rows.filter((row) => row.winner === (row.player1UserId === userId ? "1" : "2")).length;
  return rows.length === 0 ? 0 : (won / rows.length) * 100;
}

/**
 * Standings for `userIds` that have a `users` row. topPct is place ÷ all
 * accounts × 100 by balance — the richest of 100 accounts is exactly top 1%; a
 * lone account is top 100%. Career rounds and recent win rate are only read
 * for Diamond/Oracle candidates (lower tiers don't need them).
 */
export async function standingsFor(userIds: string[]): Promise<Map<string, TierStanding>> {
  if (userIds.length === 0) return new Map();
  const db = getDb();
  const ranked = db
    .select({
      userId: users.id,
      points: users.balance,
      place: sql<number>`rank() over (order by ${users.balance} desc)`.as("place"),
      total: sql<number>`count(*) over ()`.as("total"),
    })
    .from(users)
    .as("ranked");
  const rows = await db.select().from(ranked).where(inArray(ranked.userId, [...new Set(userIds)]));
  const { diamond, oracle } = TIER_REQUIREMENTS;
  return new Map(
    await Promise.all(
      rows.map(async (row): Promise<[string, TierStanding]> => {
        const topPct = (Number(row.place) / Number(row.total)) * 100;
        const diamondCandidate = row.points >= diamond.minPoints && topPct <= (diamond.topPct ?? 100);
        const matches = diamondCandidate ? (await matchRecordFor(row.userId)).played : 0;
        const oracleCandidate =
          row.points >= oracle.minPoints && topPct <= (oracle.topPct ?? 100) && matches >= (oracle.minMatches ?? 0);
        return [
          row.userId,
          { points: row.points, topPct, matches, recentWinRate: oracleCandidate ? await recentWinRate(row.userId) : 0 },
        ];
      }),
    ),
  );
}

export type RankSubject = { userId: string | null | undefined; handle?: string | null };

/**
 * Rank labels keyed by user id: a hand-granted override (app/lib/rank.ts
 * rankOverride) wins, then the balance standing, then VIEWER_RANK.
 */
export async function ranksFor(subjects: RankSubject[]): Promise<Map<string, string>> {
  const ids = subjects.flatMap((s) => (s.userId ? [s.userId] : []));
  const standings = await standingsFor(ids).catch((error) => {
    console.error("ranks unavailable", error);
    return new Map<string, TierStanding>();
  });
  const out = new Map<string, string>();
  for (const { userId, handle } of subjects) {
    if (!userId) continue;
    const standing = standings.get(userId);
    out.set(userId, rankOverride(handle) ?? (standing ? rankLabel(standing) : VIEWER_RANK));
  }
  return out;
}

/** One account's rank (see ranksFor); no account → VIEWER_RANK. */
export async function rankFor(userId: string | null | undefined, handle?: string | null): Promise<string> {
  if (!userId) return rankOverride(handle) ?? VIEWER_RANK;
  return (await ranksFor([{ userId, handle }])).get(userId) ?? VIEWER_RANK;
}
