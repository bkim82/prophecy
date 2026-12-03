"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { SignInAction } from "@/app/auth/AuthProvider";
import { EmberFlame } from "@/app/EmberFlame";
import type { FeaturedMatch, LobbyWin, TopCaller } from "@/app/lib/arenaLobby";
import { hueFromHandle } from "@/app/lib/avatar";
import { playedLabel } from "@/app/lib/playedLabel";
import { rankProgress } from "@/app/lib/rank";
import { RankBadge } from "@/app/RankBadge";

// Presentational pieces of the Arena page (app/duel/page.tsx). Every number
// here comes in as a prop from real data; a piece with nothing to show renders
// nothing (or a skeleton while loading). Styles: .arena-* in globals.css.

/** "12s ago" under a minute, then playedLabel's "16m ago" / "3h ago". */
export function agoLabel(at: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  return seconds < 60 ? `${seconds}s ago` : playedLabel(at, now);
}

export const signedDollars = (value: number) =>
  `${value >= 0 ? "+" : "−"}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const handlePath = (handle: string) => `/profile/${encodeURIComponent(handle.replace(/^@/, "").toLowerCase())}`;

/** Initial on a hue picked from the name — no image uploads needed. */
export function Avatar({ name, size = 32, tone }: { name: string; size?: number; tone?: "up" | "down" }) {
  const hue = hueFromHandle(name);
  const initial = name.replace(/^@/, "").charAt(0).toUpperCase() || "?";
  return (
    <span
      className={`arena-avatar${tone ? ` is-${tone}` : ""}`}
      style={{ "--size": `${size}px`, "--hue": hue } as CSSProperties}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

export function Skeleton({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <span className={`arena-skel ${className}`} style={style} aria-hidden="true" />;
}

/** Your rank, signed in (beta mode): the call panel's head, and on phones a readout beside the market pills. Tapping it opens the ranks carousel (app/duel/RanksModal.tsx). */
export function YourRank({ rank, className, onOpen }: { rank: string; className: string; onOpen?: () => void }) {
  const inner = (
    <>
      <span className="arena-eyebrow">Your rank</span>
      <RankBadge rank={rank} seed="viewer" />
    </>
  );
  return onOpen ? (
    <button type="button" className={`arena-your-rank ${className}`} onClick={onOpen} aria-label={`Your rank: ${rank}. See all ranks`}>
      {inner}
    </button>
  ) : (
    <span className={`arena-your-rank ${className}`}>{inner}</span>
  );
}

const embers = (value: number) => value.toLocaleString("en-US");

/** "320 to **Gold II**", "**Diamond I** needs top 10% · 100 rounds", "Top rank" — `text` for the aria label, `node` with the next rank bolded. */
function progressCaption(progress: ReturnType<typeof rankProgress>, short = false): { text: string; node: ReactNode } {
  if (!progress.next) return { text: "Top rank", node: <strong>Top rank</strong> };
  const next = progress.next.rank;
  if (progress.heldBy.length) {
    const needs = progress.heldBy.join(" · ").toLowerCase();
    return short
      ? { text: `Needs ${needs}`, node: `Needs ${needs}` }
      : { text: `${next} needs ${needs}`, node: <><strong>{next}</strong> needs {needs}</> };
  }
  return { text: `${embers(progress.toGo)} to ${next}`, node: <>{embers(progress.toGo)} to <strong>{next}</strong></> };
}

// Two jagged arcs across the fill (viewBox 0–100 × 0–10, stretched to the fill's width); CSS swaps them to crackle.
const ARCS = [
  "0,5 5,2 9,7 14,3 19,8 24,4 28,6 33,1 38,7 43,3 48,8 53,4 57,6 62,2 67,8 72,3 77,7 81,4 86,8 91,2 96,6 100,5",
  "0,5 4,8 9,3 13,6 18,1 23,7 27,4 32,9 37,3 42,6 46,2 51,8 56,4 61,7 65,3 70,9 75,4 80,6 84,1 89,7 94,4 100,5",
];

/** The electric bar: a flowing current, crackling arcs, a flickering glow and a spark riding its leading edge (styles: .arena-rank-*). */
function RankBar({ tier, fraction }: { tier: string; fraction: number }) {
  return (
    <span className="arena-rank-track" data-rank={tier} style={{ "--fill": fraction } as CSSProperties} aria-hidden="true">
      <span className="arena-rank-fill">
        <svg className="arena-rank-arcs" viewBox="0 0 100 10" preserveAspectRatio="none">
          {ARCS.map((points) => <polyline key={points} points={points} vectorEffect="non-scaling-stroke" />)}
        </svg>
      </span>
      <span className="arena-rank-spark" />
    </span>
  );
}

/**
 * How far your Embers are through the current division toward the next rank
 * (app/lib/rank.ts rankProgress). `stat` fills the chart card's stats box
 * beside Players; `deck` is the slim one in the phone deck's footer. Either
 * opens the ranks carousel (app/duel/RanksModal.tsx).
 */
export function RankProgressBar({ rank, points, variant, onOpen }: { rank: string; points: number; variant: "deck" | "stat"; onOpen?: () => void }) {
  const progress = rankProgress(rank, points);
  const { text: captionText, node: caption } = progressCaption(progress, variant === "deck");
  const label = `${rank}, ${embers(points)} Embers. ${captionText}.${onOpen ? " See all ranks" : ""}`;
  return (
    <button type="button" className={`arena-rank-progress is-${variant}`} onClick={onOpen} aria-label={label}>
      <span className="arena-rank-progress-line">
        <span className="arena-rank-progress-caption">{caption}</span>
        {variant === "stat" && onOpen && <span className="arena-rank-progress-more" aria-hidden="true">All ranks ›</span>}
      </span>
      <RankBar tier={progress.tier} fraction={progress.fraction} />
    </button>
  );
}

/** One row of recent public wins under the header. Hidden until there is one. */
export function WinsTicker({ wins, now }: { wins: LobbyWin[]; now: number }) {
  if (wins.length === 0) return null;
  return (
    <section className="arena-ticker" aria-label="Live wins">
      <span className="arena-ticker-label"><span className="arena-live-dot" aria-hidden="true" />Live wins</span>
      <ul className="arena-ticker-list">
        {wins.map((win) => (
          <li key={win.id}>
            <Link href={handlePath(win.handle)} className="arena-ticker-handle">{win.handle}</Link> won{" "}
            <span className="arena-ticker-amount"><EmberFlame className="arena-ember" />{win.amount}</span> on {win.market.toUpperCase()} {win.timerSeconds}s
            <span className="arena-ticker-ago"> · {agoLabel(win.endedAt, now)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const countdown = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

function SeatCall({ seat, align }: { seat: FeaturedMatch["seats"][number]; align: "start" | "end" }) {
  const tone = seat.pnl === null || seat.pnl === 0 ? undefined : seat.pnl > 0 ? "up" : "down";
  return (
    <div className={`arena-featured-seat is-${align}`}>
      {align === "start" && <Avatar name={seat.name} size={36} tone={tone} />}
      <div className="arena-featured-who">
        <strong>{seat.name}</strong>
        <span className={`arena-featured-call${tone ? ` is-${tone}` : ""}`}>
          <span>{seat.side ? (seat.side === "long" ? "Long" : "Short") : "Flat"}</span>
          {seat.pnl !== null && <span className="arena-featured-pnl">{signedDollars(seat.pnl)}</span>}
        </span>
      </div>
      {align === "end" && <Avatar name={seat.name} size={36} tone={tone} />}
    </div>
  );
}

/**
 * One live public round: both seats' current call and P&L, and its clock.
 * Counts down locally from the poll's `msLeft`; gone once it hits zero.
 * No "Watch" link: there is no spectator view yet (docs/roadmap.md).
 */
export function FeaturedMatchStrip({ match, receivedAt }: { match: FeaturedMatch | null; receivedAt: number }) {
  const [now, setNow] = useState(receivedAt);
  useEffect(() => {
    if (!match) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [match]);
  if (!match) return null;
  // `now` can trail a fresh poll by up to a tick; never count that as time gained.
  const left = match.msLeft - Math.max(0, now - receivedAt);
  if (left <= 0) return null;
  const [first, second] = match.seats;
  return (
    <section className="arena-featured" aria-label={`Live match: ${first.name} versus ${second.name}, ${match.market.toUpperCase()} ${match.timerSeconds}s`}>
      <span className="arena-featured-label">Live match · {match.market.toUpperCase()}</span>
      <SeatCall seat={first} align="end" />
      <div className="arena-featured-vs">
        <span>VS</span>
        <time className="arena-mono" aria-label={`${Math.ceil(left / 1000)} seconds left`}>{countdown(left)}</time>
      </div>
      <SeatCall seat={second} align="start" />
    </section>
  );
}

/** Today's (rolling 24h) best callers by net Embers. Hidden until someone has played. */
export function TopCallers({ leaders }: { leaders: TopCaller[] | null }) {
  if (leaders !== null && leaders.length === 0) return null;
  return (
    <section className="arena-card arena-leaders" aria-labelledby="arena-leaders-title">
      <div className="arena-card-head">
        <h2 id="arena-leaders-title">Top callers today</h2>
        {/* TODO: link "Full leaderboard →" once a leaderboard page exists; the full board only lives in the feed rail (app/OraclesLeaderboard.tsx). */}
      </div>
      <ol className="arena-leader-list">
        {leaders === null
          ? Array.from({ length: 3 }, (_, i) => (
              <li key={i} className="arena-leader-row is-loading">
                <Skeleton style={{ width: 18, height: 12 }} />
                <Skeleton className="is-round" style={{ width: 32, height: 32 }} />
                <Skeleton style={{ flex: 1, height: 12 }} />
                <Skeleton style={{ width: 60, height: 12 }} />
              </li>
            ))
          : leaders.map((leader, i) => (
              <li key={leader.handle} className="arena-leader-row" data-place={i + 1}>
                <span className="arena-leader-rank arena-mono">{String(i + 1).padStart(2, "0")}</span>
                <Avatar name={leader.handle} />
                <Link href={handlePath(leader.handle)} className="arena-leader-name">{leader.handle}</Link>
                <span className="arena-leader-record">{leader.won}W · {leader.lost}L</span>
                <span className={`arena-leader-pnl arena-mono ${leader.net >= 0 ? "is-up" : "is-down"}`}>
                  {leader.net >= 0 ? "+" : "−"}{Math.abs(leader.net).toLocaleString("en-US")}
                </span>
              </li>
            ))}
      </ol>
    </section>
  );
}

export type RecentResult = {
  id: string;
  market: string;
  result: "won" | "lost" | "tie";
  yourProfit: number | null;
  opponentName: string;
  playedAt: number;
};

const RESULT_LABEL: Record<RecentResult["result"], string> = { won: "Won", lost: "Lost", tie: "Tie" };

function ResultSkeletons() {
  return (
    <div className="arena-result-skeletons" aria-hidden="true">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i}>
          <Skeleton className="is-round" style={{ width: 28, height: 28 }} />
          <Skeleton style={{ flex: 1, height: 12 }} />
          <Skeleton style={{ width: 54, height: 12 }} />
        </div>
      ))}
    </div>
  );
}

/** Your newest settled Pulse matches; signed out, a placeholder and a sign-in. */
export function RecentResults({ isSignedIn, results, now }: { isSignedIn: boolean | undefined; results: RecentResult[] | null; now: number }) {
  return (
    <section className="arena-card arena-results" aria-labelledby="arena-results-title">
      <div className="arena-card-head">
        <h2 id="arena-results-title">Your recent results</h2>
        <span className="arena-card-meta">Pulse matches</span>
      </div>
      {isSignedIn === false ? (
        <>
          <ResultSkeletons />
          <div className="arena-results-empty">
            <p>Your wins, losses and streaks show up here.</p>
            <SignInAction><button type="button" className="arena-ghost-button">Sign in to track results</button></SignInAction>
          </div>
        </>
      ) : results === null ? (
        <ResultSkeletons />
      ) : results.length === 0 ? (
        <div className="arena-results-empty">
          <p>No results yet. Finish a Pulse match and it shows up here.</p>
        </div>
      ) : (
        <ul className="arena-result-list">
          {results.map((result) => (
            <li key={result.id} className="arena-result-row">
              <Avatar name={result.opponentName} size={28} />
              <span className="arena-result-main">
                <strong>{result.market.toUpperCase()} <span className="arena-muted">vs {result.opponentName}</span></strong>
                <span className="arena-muted">{agoLabel(result.playedAt, now)}</span>
              </span>
              <span className={`arena-result-tag is-${result.result}`}>{RESULT_LABEL[result.result]}</span>
              <span className={`arena-result-pnl${result.yourProfit === null ? "" : result.yourProfit >= 0 ? " is-up" : " is-down"}`}>
                {result.yourProfit === null ? "—" : signedDollars(result.yourProfit)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
