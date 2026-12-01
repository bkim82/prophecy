import { lobbyInvitePath, type LobbyFriend } from "@/app/lib/lobbyInvite";
import { blockedIdsFor } from "@/lib/blocks";
import { friendAccounts, friendIdsAmong } from "@/lib/follows";
import { findMatch, type MatchRow } from "@/lib/match";
import { messageCountSince, peersFor, saveMessage } from "@/lib/messages";
import { onlineIdsAmong } from "@/lib/presence";
import { handleFor, publicProfileFor } from "@/lib/profile";
import { mutationRequestFailure } from "@/lib/requestSecurity";
import { getViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
// Friends offered on the queue screen.
const SUGGESTIONS = 12;
// Shares the Messages send route's per-minute budget (app/api/messages/thread/route.ts).
const PER_MINUTE = 30;

// Your own still-open lobby; anything else reads as not found.
async function hostedLobby(id: string, userId: string): Promise<MatchRow | null> {
  const row = await findMatch(id);
  return row && row.status === "open" && row.player1UserId === userId && !row.botState ? row : null;
}

/**
 * GET → { friends }: who the queue screen (app/duel/QueueScreen.tsx) suggests
 * inviting to your open lobby — accounts you follow each other with
 * (lib/follows.ts friendAccounts), online ones first, minus blocks either way.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = (await getViewer())?.userId;
  if (!userId) return Response.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await hostedLobby(id, userId))) return Response.json({ error: "Not found" }, { status: 404 });

  const [accounts, blocked] = await Promise.all([friendAccounts(userId, SUGGESTIONS + 8), blockedIdsFor(userId)]);
  const allowed = accounts.filter((account) => !blocked.has(account.userId)).slice(0, SUGGESTIONS);
  const [peers, online] = await Promise.all([peersFor(allowed), onlineIdsAmong(allowed.map((account) => account.userId))]);
  const friends: LobbyFriend[] = allowed
    .flatMap((account) => {
      const peer = peers.get(account.userId);
      return peer ? [{ ...peer, online: online.has(account.userId) }] : [];
    })
    // Stable: most recently befriended first within each group.
    .sort((a, b) => Number(b.online) - Number(a.online));
  return Response.json({ friends }, { headers: NO_STORE });
}

/**
 * POST { handle } → 201: sends a friend your lobby's invite link as a direct
 * message (lib/messages.ts saveMessage), which the Messages dock shows as a
 * Join card (app/lib/lobbyInvite.ts). Only the lobby's host, only to someone
 * you follow each other with, never across a block; rate limited with the
 * rest of your messages.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (mutationRequestFailure(request)) return Response.json({ error: "Bad request" }, { status: 400 });
  const userId = (await getViewer())?.userId;
  if (!userId) return Response.json({ error: "Sign in to invite friends." }, { status: 401 });
  const { id } = await ctx.params;
  const body: unknown = await request.json().catch(() => null);
  const handle = body && typeof body === "object" && "handle" in body && typeof body.handle === "string" ? body.handle : "";
  const stored = handle.replace(/^@/, "").toLowerCase().slice(0, 40);

  const [lobby, friend, ownHandle, blocked, lastMinute] = await Promise.all([
    hostedLobby(id, userId),
    stored ? publicProfileFor(stored) : null,
    handleFor(userId),
    blockedIdsFor(userId),
    messageCountSince(userId, new Date(Date.now() - 60_000)),
  ]);
  if (!lobby) return Response.json({ error: "This lobby has closed." }, { status: 404 });
  if (!ownHandle) return Response.json({ error: "Choose your @handle on your profile before inviting friends." }, { status: 403 });
  const isFriend = friend && friend.userId !== userId && !blocked.has(friend.userId) && (await friendIdsAmong(userId, [friend.userId])).has(friend.userId);
  if (!friend || !isFriend) return Response.json({ error: "You can only invite friends." }, { status: 403 });
  if (lastMinute >= PER_MINUTE) {
    return Response.json({ error: "Slow down — try again in a minute." }, { status: 429, headers: { "Retry-After": "60" } });
  }

  // mutationRequestFailure has already checked Origin against this host.
  const origin = request.headers.get("origin") ?? new URL(request.url).origin;
  const terms = lobby.isPrivate ? "no wager" : `${lobby.wager} Embers each`;
  const text = `Join my ${lobby.isPrivate ? "private " : ""}${lobby.market.toUpperCase()} Pulse lobby · ${lobby.timerSeconds}s round, ${terms}`;
  await saveMessage(userId, friend.userId, { body: `${text}\n${origin}${lobbyInvitePath(lobby.market, lobby.id)}`, photos: [], postId: null });
  return new Response(null, { status: 201, headers: NO_STORE });
}
