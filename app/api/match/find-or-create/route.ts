import { and, asc, eq, gt, isNull, isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { matches } from "@/db/schema";
import { refundBalance, reserveBalance } from "@/lib/balance";
import { productForMarket } from "@/lib/spotPrice";
import { MAX_ROUND_SECONDS, ladderDistance, presenceCutoff, readBody, withinLadderGap } from "@/lib/match";
import { isPulseWager } from "@/lib/pulse";
import { getViewer } from "@/lib/viewer";
import { matchmakingRankFor } from "@/lib/profile";

export const dynamic = "force-dynamic";

// Criteria have to agree exactly for two players to share a round, so wagers
// are a fixed menu (PULSE_WAGER_OPTIONS) rather than free-form.
const MIN_TIMER = 10;
const MAX_TIMER = MAX_ROUND_SECONDS;

/**
 * POST { playerId, market, mode, wager, timerSeconds, private? } → { matchId, status }
 *
 * `private: true` skips matchmaking and opens an invite-only lobby with no
 * wager (`wager` is ignored and stored as 0): it is never listed, matched or
 * given a house bot, so the only way in is the host's shared invite link.
 *
 * Joins the live `open` match with identical criteria whose host is nearest on
 * the rank ladder (app/lib/rank.ts ladderPosition), oldest first among equals.
 * The host must be within the gap their wait has earned (ladderGap: 1 division
 * at once, so high Bronze meets low Silver, widening to a full tier). Otherwise
 * opens one stamped with the caller's tier and ladder position.
 * `status` is what the caller lands in: `predict` means a seat was taken and
 * the room is live, `open` means the lobby should queue rather than navigate.
 * The join is a guarded UPDATE, so two players pressing Play at the same
 * instant can't both claim the same seat — the loser falls through to the
 * next candidate and finally to creating its own row.
 */
export async function POST(request: Request) {
  const userId = (await getViewer())?.userId;
  if (!userId) return Response.json({ error: "Sign in to play" }, { status: 401 });
  const body = await readBody(request);
  const playerId = typeof body.playerId === "string" ? body.playerId : "";
  const market = typeof body.market === "string" ? body.market : "";
  const mode = typeof body.mode === "string" ? body.mode : "";
  const isPrivate = body.private === true;
  const wager = isPrivate ? 0 : Number(body.wager);
  const timerSeconds = Number(body.timerSeconds);

  if (!playerId) {
    return Response.json({ error: "Missing playerId" }, { status: 400 });
  }
  if (!productForMarket(market)) {
    return Response.json({ error: "Unsupported market" }, { status: 400 });
  }
  if (mode !== "pulse") {
    return Response.json({ error: "Unsupported mode" }, { status: 400 });
  }
  if (!isPrivate && !isPulseWager(wager)) {
    return Response.json({ error: "Invalid wager" }, { status: 400 });
  }
  if (
    !Number.isInteger(timerSeconds) ||
    timerSeconds < MIN_TIMER ||
    timerSeconds > MAX_TIMER
  ) {
    return Response.json({ error: "Invalid timer" }, { status: 400 });
  }

  const db = getDb();
  // Invite rounds ignore tier, like challenges.
  const ranked = isPrivate ? null : await matchmakingRankFor(userId);
  const tier = ranked?.tier ?? null;
  const ladder = ranked?.ladder ?? null;
  // A private lobby never takes someone else's seat; it always opens its own.
  const candidates = ladder === null ? [] : await db
    .select()
    .from(matches)
    .where(and(
      eq(matches.status, "open"),
      eq(matches.market, market),
      eq(matches.mode, mode),
      eq(matches.wager, wager),
      eq(matches.timerSeconds, timerSeconds),
      // Ranked matchmaking: nearby divisions, across tier lines.
      withinLadderGap(ladder),
      eq(matches.isPrivate, false),
      isNotNull(matches.player1UserId),
      gt(matches.player1LastSeen, presenceCutoff()),
      // Play pairs real players first; a lonely queue gets a bot after a few
      // seconds (lib/bots.ts seatBotIfWaiting). Bot hosts are joined from the list.
      isNull(matches.botState),
      // Challenge rounds are private to the challenger.
      isNull(matches.invitedUserId),
    ))
    .orderBy(ladderDistance(ladder), asc(matches.createdAt))
    .limit(5);

  // A double-tapped Play button should land back in the room you already
  // opened rather than stacking a second empty match behind it.
  const own = candidates.find(
    (row) => row.player1Id === playerId && row.player1UserId === userId,
  );
  if (own) {
    return Response.json({ matchId: own.id, status: own.status, created: false });
  }

  for (const candidate of candidates) {
    const reserved = await reserveBalance(userId, wager);
    if (!reserved) {
      return Response.json({ error: "Insufficient balance" }, { status: 402 });
    }
    const now = new Date();
    const [joined] = await db
      .update(matches)
      .set({
        player2Id: playerId,
        player2UserId: userId,
        player2LastSeen: now,
        status: "predict",
        // Starts the 5s pre-round countdown for both players at the same instant.
        predictStartAt: now,
      })
      .where(
        and(
          eq(matches.id, candidate.id),
          eq(matches.status, "open"),
          isNull(matches.player2Id),
        ),
      )
      .returning();
    if (joined) {
      return Response.json({ matchId: joined.id, status: "predict", created: false });
    }
    await refundBalance(userId, wager);
  }

  const reserved = await reserveBalance(userId, wager);
  if (!reserved) {
    return Response.json({ error: "Insufficient balance" }, { status: 402 });
  }
  const now = new Date();
  const matchId = crypto.randomUUID();
  try {
    const [created] = await db
      .insert(matches)
      .values({
        id: matchId,
        market,
        mode,
        wager,
        timerSeconds,
        tier,
        ladder,
        isPrivate,
        status: "open",
        player1Id: playerId,
        player1UserId: userId,
        player1LastSeen: now,
        createdAt: now,
      })
      .returning();

    return Response.json({ matchId: created.id, status: "open", created: true });
  } catch (error) {
    await refundBalance(userId, wager);
    throw error;
  }
}
