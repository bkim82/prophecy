import "server-only";

import { and, desc, eq, gt, inArray, isNull, like } from "drizzle-orm";
import { getDb } from "@/db";
import { directMessages, matches } from "@/db/schema";
import { lobbyInviteIn, lobbyInviteMatchId, type LobbyInviteNotice } from "@/app/lib/lobbyInvite";
import { playedLabel } from "@/app/lib/playedLabel";
import { blockedIdsFor } from "@/lib/blocks";
import { accountsFor } from "@/lib/profile";

// Lobby invites for the header bell. An invite is only a direct message
// (POST /api/match/[id]/invite), and the Messages envelope isn't on phones or
// in beta mode, so the heartbeat (POST /api/presence) also surfaces recent ones
// whose lobby is still joinable.

// Invites older than this aren't news, even if the lobby is still open.
const INVITE_WINDOW_MS = 15 * 60_000;
// A host whose queue screen hasn't polled for this long has left (lobbies
// aren't closed when the host walks away). Looser than PRESENCE_MS
// (lib/match.ts) so a host who briefly backgrounds their tab doesn't flicker it.
const HOST_GONE_MS = 2 * 60_000;
const LIMIT = 10;

/** Invites sent to you in the last 15 minutes by the lobby's own host, still open with seat 2 empty, newest first, one per lobby. */
export async function incomingLobbyInvites(userId: string): Promise<LobbyInviteNotice[]> {
  const now = Date.now();
  const rows = await getDb()
    .select({ id: directMessages.id, senderId: directMessages.senderId, body: directMessages.body, createdAt: directMessages.createdAt })
    .from(directMessages)
    .where(
      and(
        eq(directMessages.recipientId, userId),
        gt(directMessages.createdAt, new Date(now - INVITE_WINDOW_MS)),
        like(directMessages.body, "%?invite=1%"),
      ),
    )
    .orderBy(desc(directMessages.createdAt))
    .limit(LIMIT);
  if (rows.length === 0) return [];

  const parsed = rows.flatMap((row) => {
    const invite = lobbyInviteIn(row.body);
    const matchId = invite && lobbyInviteMatchId(invite.href);
    return invite && matchId ? [{ ...row, ...invite, matchId }] : [];
  });
  if (parsed.length === 0) return [];

  const [open, blocked, accounts] = await Promise.all([
    getDb()
      .select({ id: matches.id, hostId: matches.player1UserId })
      .from(matches)
      .where(
        and(
          inArray(matches.id, [...new Set(parsed.map((row) => row.matchId))]),
          eq(matches.status, "open"),
          isNull(matches.player2Id),
          gt(matches.player1LastSeen, new Date(now - HOST_GONE_MS)),
        ),
      ),
    blockedIdsFor(userId),
    accountsFor([...new Set(parsed.map((row) => row.senderId))]),
  ]);
  const hostOf = new Map(open.map((row) => [row.id, row.hostId]));
  const accountOf = new Map(accounts.map((account) => [account.userId, account]));

  const seen = new Set<string>();
  return parsed.flatMap((row) => {
    const account = accountOf.get(row.senderId);
    // Only the host's own invite: a link forwarded by someone else isn't "their lobby".
    if (seen.has(row.matchId) || hostOf.get(row.matchId) !== row.senderId || blocked.has(row.senderId) || !account) return [];
    seen.add(row.matchId);
    return [
      {
        id: row.id,
        handle: `@${account.handle}`,
        name: account.displayName ?? account.handle,
        text: row.text,
        href: row.href,
        sentLabel: playedLabel(row.createdAt.getTime(), now),
      },
    ];
  });
}
