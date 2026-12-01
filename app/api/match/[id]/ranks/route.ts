import { findMatch, roleOf } from "@/lib/match";
import { handleFor } from "@/lib/profile";
import { ranksFor } from "@/lib/ranks";
import { hueFromHandle } from "@/app/lib/avatar";
import { tierForRank } from "@/app/lib/rank";
import { getViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

const BOT_DIVISIONS = ["I", "II", "III"];

/**
 * GET ?playerId= → { you, opponent } rank labels ("Gold II") for the match
 * room's avatar rings (app/PulseMatch.tsx GlassAvatar). Separate from the 1s
 * poll so the standings query runs once per room, not once per tick.
 * `opponent` is null until someone takes the seat. A house bot (no `users`
 * row) wears the match tier — or yours, on bot-hosted slots — with a stable
 * per-persona division, so its ring doesn't give it away as a bot.
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = (await getViewer())?.userId;
  if (!userId) return Response.json({ error: "Sign in to play" }, { status: 401 });
  const { id } = await ctx.params;
  const playerId = new URL(request.url).searchParams.get("playerId") ?? "";
  if (!playerId) return Response.json({ error: "Missing playerId" }, { status: 400 });

  const row = await findMatch(id);
  if (!row) return Response.json({ error: "Match not found" }, { status: 404 });
  const role = roleOf(row, playerId);
  if (!role || (role === 1 ? row.player1UserId : row.player2UserId) !== userId) {
    return Response.json({ error: "Not in this match" }, { status: 403 });
  }

  const opponentUserId = role === 1 ? row.player2UserId : row.player1UserId;
  const opponentIsBot = row.botState !== null && row.botState.role !== role;
  const humans = [userId, ...(opponentUserId && !opponentIsBot ? [opponentUserId] : [])];
  const handles = await Promise.all(humans.map((uid) => handleFor(uid).catch(() => null)));
  const ranks = await ranksFor(humans.map((uid, i) => ({ userId: uid, handle: handles[i] })));

  const you = ranks.get(userId) ?? null;
  let opponent: string | null = null;
  if (opponentUserId && opponentIsBot) {
    const tier = tierForRank(row.tier ?? you);
    opponent = `${tier.charAt(0).toUpperCase()}${tier.slice(1)} ${BOT_DIVISIONS[hueFromHandle(opponentUserId) % BOT_DIVISIONS.length]}`;
  } else if (opponentUserId) {
    opponent = ranks.get(opponentUserId) ?? null;
  }

  return Response.json({ you, opponent }, { headers: { "Cache-Control": "no-store" } });
}
