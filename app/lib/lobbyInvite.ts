import type { Peer } from "@/app/lib/messageRules";

// Arena lobby invite links: the queue screen copies them (app/duel/QueueScreen.tsx),
// POST /api/match/[id]/invite sends them as a direct message, and the Messages
// dock turns one found in a message body into a Join card (app/MessagesDock.tsx).

/** The room's `?invite=1` path, which auto-joins whoever opens it as player 2. */
export const lobbyInvitePath = (market: string, matchId: string) =>
  `/duel/${encodeURIComponent(market)}/pulse/${encodeURIComponent(matchId)}?invite=1`;

// Any origin (or none): only the path is ever followed, so a link pasted from
// another host can't send the reader off-site.
const INVITE_LINK = /(?:https?:\/\/[^\s/]+)?(\/duel\/[a-z0-9]+\/pulse\/[A-Za-z0-9-]{1,64}\?invite=1)(?![\w&=])/i;

/** The first invite link in a message body, as a same-site path, and the text around it. */
export function lobbyInviteIn(body: string): { href: string; text: string } | null {
  const found = INVITE_LINK.exec(body);
  if (!found) return null;
  const text = (body.slice(0, found.index) + body.slice(found.index + found[0].length)).replace(/[\s:·—-]+$/, "").trim();
  return { href: found[1], text };
}

/** The match id in an invite path from lobbyInviteIn, or null. */
export function lobbyInviteMatchId(href: string): string | null {
  const found = /^\/duel\/[a-z0-9]+\/pulse\/([A-Za-z0-9-]{1,64})\?invite=1$/i.exec(href);
  return found ? found[1] : null;
}

/** A friend the queue screen offers to invite (GET /api/match/[id]/invite). */
export type LobbyFriend = Peer & { online: boolean };

/**
 * A lobby invite sent to you whose lobby is still waiting for a second player,
 * as the header bell gets it from the heartbeat (POST /api/presence,
 * lib/lobbyInvites.ts). `id` is the invite message's id.
 */
export type LobbyInviteNotice = { id: string; handle: string; name: string; text: string; href: string; sentLabel: string };
