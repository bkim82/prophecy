"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { EmberFlame } from "@/app/EmberFlame";
import { lobbyInvitePath, type LobbyFriend } from "@/app/lib/lobbyInvite";
import { PeerAvatar } from "@/app/MessagesDock";

// The Arena's "waiting for an opponent" screen (app/duel/page.tsx `queue`):
// a radar loader, the round's terms, a copyable invite link for any lobby,
// and — in a private lobby — friends to invite by direct message
// (POST /api/match/[id]/invite → a Join card in their Messages dock).

// Friends' online dots go stale slowly; this is a lobby, not a room.
const FRIENDS_POLL_MS = 15_000;
// Public matchmaking widens one division per 3s (app/lib/rank.ts LADDER_GAP)
// and seats a house bot after 3–9s (lib/bots.ts), so the copy moves on with it.
const WIDENING_AFTER_S = 3;
const STILL_LOOKING_AFTER_S = 10;
const COPIED_MS = 2000;

export type QueueInfo = {
  matchId: string;
  market: string;
  marketLabel: string;
  wager: number;
  timerSeconds: number;
  isPrivate: boolean;
};

type InviteStatus = "sending" | "sent" | "error";
type InviteState = { matchId: string; friends: LobbyFriend[] | null; status: Record<string, InviteStatus>; error: string | null };
const NO_STATUS: Record<string, InviteStatus> = {};

export type LobbyInvites = {
  /** null while the first load is in flight. */
  friends: LobbyFriend[] | null;
  status: Record<string, InviteStatus>;
  error: string | null;
  invite: (handle: string) => void;
};

/**
 * Friend suggestions and invite state for the open lobby. Lives in the page,
 * not the screen, because the desktop panel and the phone deck both render
 * the screen (CSS shows one) and should share one list and one set of sends.
 */
export function useLobbyInvites(matchId: string | null, enabled: boolean, onInvited: () => void): LobbyInvites {
  // Keyed by lobby, so a new queue starts from a clean slate without a reset effect.
  const [state, setState] = useState<InviteState | null>(null);
  const update = useCallback(
    (id: string, change: (current: InviteState) => Partial<InviteState>) =>
      setState((prev) => {
        const base = prev?.matchId === id ? prev : { matchId: id, friends: null, status: {}, error: null };
        return { ...base, ...change(base) };
      }),
    [],
  );

  useEffect(() => {
    if (!matchId || !enabled) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const res = await fetch(`/api/match/${encodeURIComponent(matchId)}/invite`, { cache: "no-store" });
        if (cancelled) return;
        // Lobby gone or not ours: the queue poll will notice; stop asking.
        if (res.status === 404 || res.status === 401) {
          update(matchId, (current) => ({ friends: current.friends ?? [] }));
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { friends: LobbyFriend[] };
          if (!cancelled) update(matchId, () => ({ friends: data.friends }));
        }
      } catch {
        if (!cancelled) update(matchId, (current) => ({ friends: current.friends ?? [] }));
      }
      if (!cancelled) timerId = setTimeout(load, FRIENDS_POLL_MS);
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timerId);
    };
  }, [matchId, enabled, update]);

  const invite = useCallback(
    (handle: string) => {
      if (!matchId) return;
      const mark = (status: InviteStatus, error: string | null = null) =>
        update(matchId, (current) => ({ status: { ...current.status, [handle]: status }, error }));
      mark("sending");
      fetch(`/api/match/${encodeURIComponent(matchId)}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handle }),
      })
        .then(async (res) => {
          if (res.ok) {
            mark("sent");
            onInvited();
            return;
          }
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          mark("error", data?.error ?? "Couldn't send that invite.");
        })
        .catch(() => mark("error", "Couldn't send that invite."));
    },
    [matchId, onInvited, update],
  );

  const current = state && state.matchId === matchId ? state : null;
  return { friends: current?.friends ?? null, status: current?.status ?? NO_STATUS, error: current?.error ?? null, invite };
}

// Origin and share support never change while the page is open.
const subscribeNever = () => () => {};

const clock =(seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function statusLine(queue: QueueInfo, seconds: number) {
  if (queue.isPrivate) return "Only people with your link can join. The round starts the moment they do.";
  if (seconds < WIDENING_AFTER_S) return "Looking for a trader near your rank…";
  if (seconds < STILL_LOOKING_AFTER_S) return "Widening the search…";
  return "Still looking. Send the link to pull a friend in.";
}

type Props = {
  queue: QueueInfo;
  seconds: number;
  invites: LobbyInvites;
  /** A link went out: the queue poll holds the house bot a while (app/duel/page.tsx INVITE_HOLD_MS). */
  onLinkSent: () => void;
  /** The share sheet opened: hold the bot now; call the returned undo if nothing was sent. */
  onShareOpen: () => () => void;
  onCancel: () => void;
  /** Someone took the seat: the panel holds, locked, while the room loads (app/duel/page.tsx enterMatch). */
  found?: boolean;
};

export function QueueScreen({ queue, seconds, invites, onLinkSent, onShareOpen, onCancel, found = false }: Props) {
  // Browser-only facts; the server snapshot keeps hydration consistent.
  const origin = useSyncExternalStore(subscribeNever, () => window.location.origin, () => "");
  const canShare = useSyncExternalStore(subscribeNever, () => typeof navigator.share === "function", () => false);
  const [copy, setCopy] = useState<"idle" | "copied" | "shared" | "error">("idle");
  useEffect(() => {
    if (copy !== "copied" && copy !== "shared") return;
    const id = setTimeout(() => setCopy("idle"), COPIED_MS);
    return () => clearTimeout(id);
  }, [copy]);

  const path = lobbyInvitePath(queue.market, queue.matchId);
  const url = `${origin}${path}`;

  const copyLink = async () => {
    try {
      if (!navigator.clipboard) throw new Error("No clipboard");
      await navigator.clipboard.writeText(url);
      onLinkSent();
      setCopy("copied");
    } catch {
      setCopy("error");
    }
  };

  const shareLink = async () => {
    // Hold the bot while the share sheet is open too; undo if nothing went out.
    const undo = onShareOpen();
    try {
      await navigator.share({
        title: "Join my Prophecy arena",
        text: `Tap to play a ${queue.marketLabel} Pulse arena against me.`,
        url,
      });
      onLinkSent();
      setCopy("shared");
    } catch (error) {
      undo();
      if (error instanceof DOMException && error.name === "AbortError") return;
      setCopy("error");
    }
  };

  const { friends, status, error, invite } = invites;
  const onlineCount = friends?.filter((friend) => friend.online).length ?? 0;

  return (
    <section
      className={`arena-qs${queue.isPrivate ? " is-private" : ""}`}
      aria-labelledby="arena-qs-title"
      style={{ "--coin": `var(--market-${queue.market})` } as CSSProperties}
    >
      <div className="arena-qs-head">
        <span className="arena-eyebrow">{queue.isPrivate ? "Private lobby" : "In queue"}</span>
        <span className="arena-qs-clock arena-mono" aria-label={`Waiting ${seconds} seconds`}>{clock(seconds)}</span>
      </div>

      <div className="arena-qs-radar" aria-hidden="true">
        <span className="arena-qs-ring" style={{ "--i": 0 } as CSSProperties} />
        <span className="arena-qs-ring" style={{ "--i": 1 } as CSSProperties} />
        <span className="arena-qs-ring" style={{ "--i": 2 } as CSSProperties} />
        <span className="arena-qs-sweep" />
        <span className="arena-qs-blip" style={{ "--a": "38deg", "--r": "34%" } as CSSProperties} />
        <span className="arena-qs-blip" style={{ "--a": "205deg", "--r": "24%", "--d": "1.1s" } as CSSProperties} />
        <span className="arena-qs-core">
          {queue.isPrivate ? (
            <svg viewBox="0 0 24 24" width="20" height="20"><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></svg>
          ) : (
            queue.marketLabel
          )}
        </span>
      </div>

      <div className="arena-qs-copy">
        {found ? (
          <strong id="arena-qs-title">Opponent found</strong>
        ) : (
          <strong id="arena-qs-title">{queue.isPrivate ? "Waiting for your friend" : "Finding an opponent"}<span className="arena-qs-dots" aria-hidden="true" /></strong>
        )}
        <p className="arena-muted" aria-live="polite">{found ? "Entering the arena…" : statusLine(queue, seconds)}</p>
      </div>

      <ul className="arena-qs-terms" aria-label="Round terms">
        <li><span className="arena-qs-coin" aria-hidden="true" />{queue.marketLabel} Pulse</li>
        <li>{queue.timerSeconds}s round</li>
        {queue.isPrivate ? (
          <li>No wager</li>
        ) : (
          <li><EmberFlame className="arena-ember" />{queue.wager} → {queue.wager * 2}<span className="sr-only"> Embers: your stake, then the winner&rsquo;s pot</span></li>
        )}
      </ul>

      <div className="arena-qs-link">
        <label className="arena-eyebrow" htmlFor={`arena-qs-url-${queue.matchId}`}>Invite link</label>
        <div className="arena-qs-link-row">
          <input
            id={`arena-qs-url-${queue.matchId}`}
            className="arena-mono"
            readOnly
            value={url.replace(/^https?:\/\//, "")}
            onFocus={(event) => event.currentTarget.select()}
          />
          <button type="button" className="arena-qs-copy-btn" onClick={copyLink} data-done={copy === "copied" || undefined}>
            {copy === "copied" ? (
              <><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>Copied</>
            ) : (
              <><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" /></svg>Copy</>
            )}
          </button>
          {canShare && (
            <button type="button" className="arena-qs-icon-btn" onClick={shareLink} aria-label={copy === "shared" ? "Shared" : "Share invite"}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" /></svg>
            </button>
          )}
        </div>
        {copy === "error" && <span className="arena-muted arena-note">Couldn&rsquo;t copy. Select the link above and copy it yourself.</span>}
      </div>

      {queue.isPrivate && (
        <div className="arena-qs-friends">
          <div className="arena-qs-friends-head">
            <span className="arena-eyebrow">Invite friends</span>
            {friends && friends.length > 0 && <span className="arena-muted">{onlineCount} online</span>}
          </div>
          {friends === null ? (
            <ul className="arena-qs-friend-list" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <li key={i} className="arena-qs-friend is-skeleton"><span /><span /></li>
              ))}
            </ul>
          ) : friends.length === 0 ? (
            <p className="arena-qs-empty arena-muted">Friends are people you follow who follow you back. None yet, so copy the link instead.</p>
          ) : (
            <ul className="arena-qs-friend-list">
              {friends.map((friend) => {
                const sent = status[friend.handle];
                return (
                  <li key={friend.handle} className="arena-qs-friend">
                    <span className="arena-qs-avatar">
                      <PeerAvatar peer={friend} small />
                      {friend.online && <span className="arena-qs-online" title="Online" />}
                    </span>
                    <span className="arena-qs-friend-name">
                      <strong>{friend.name}</strong>
                      <span className="arena-muted">{friend.handle}{friend.online ? " · online" : ""}</span>
                    </span>
                    <button
                      type="button"
                      className="arena-qs-invite"
                      data-state={sent}
                      disabled={sent === "sending" || sent === "sent"}
                      onClick={() => invite(friend.handle)}
                    >
                      {sent === "sent" ? "Invited" : sent === "sending" ? "Sending…" : sent === "error" ? "Retry" : "Invite"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {error && <span className="arena-muted arena-note" role="alert">{error}</span>}
        </div>
      )}

      <button type="button" className="arena-ghost-button is-quiet arena-qs-cancel" onClick={onCancel} disabled={found}>
        {queue.isPrivate ? "Close lobby" : "Leave queue"}
      </button>
    </section>
  );
}
