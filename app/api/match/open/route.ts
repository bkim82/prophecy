import { and, desc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import { getDb } from "@/db";
import { matches } from "@/db/schema";
import { presenceCutoff, withinLadderGap } from "@/lib/match";
import { ensureBotSlots, listedCreatedAt } from "@/lib/bots";
import { getViewer } from "@/lib/viewer";
import { matchmakingRankFor } from "@/lib/profile";

export const dynamic = "force-dynamic";

const LIMIT = 12;

/**
 * GET ?market=&mode=&playerId= → { matches: [...] } for the lobby's list.
 *
 * Stale rows are filtered by heartbeat rather than deleted: an abandoned match
 * just stops being visible and matchable, which is why there is no cleanup job.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const market = searchParams.get("market");
  const mode = searchParams.get("mode");
  const playerId = searchParams.get("playerId");

  await ensureBotSlots();
  // Signed in, a human-hosted queue only counts if its host is within your
  // ladder gap — the only ones Play could pair you with. Signed out sees every queue.
  const viewerId = (await getViewer())?.userId;
  const ladder = viewerId ? (await matchmakingRankFor(viewerId)).ladder : null;
  const rows = await getDb()
    .select()
    .from(matches)
    .where(
      and(
        eq(matches.status, "open"),
        isNotNull(matches.player1UserId),
        // Bot hosts never heartbeat; they are always "here".
        or(gt(matches.player1LastSeen, presenceCutoff()), isNotNull(matches.botState)),
        // Challenge rounds are private to the challenger.
        isNull(matches.invitedUserId),
        // Private lobbies are invite-link only.
        eq(matches.isPrivate, false),
        ...(ladder !== null ? [or(isNotNull(matches.botState), withinLadderGap(ladder))] : []),
        ...(market ? [eq(matches.market, market)] : []),
        ...(mode ? [eq(matches.mode, mode)] : []),
      ),
    )
    .orderBy(desc(matches.createdAt))
    .limit(LIMIT);

  return Response.json(
    {
      matches: rows.map((row) => ({
        id: row.id,
        market: row.market,
        mode: row.mode,
        wager: row.wager,
        timerSeconds: row.timerSeconds,
        createdAt: listedCreatedAt(row),
        isYours: playerId !== null && row.player1Id === playerId,
      })),
      serverNow: Date.now(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
