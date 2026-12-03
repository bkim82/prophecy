"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { ChevronIcon, CloseIcon, LockIcon } from "@/app/icons";
import { EmberFlame } from "@/app/EmberFlame";
import { RANK_TIERS, tierForRank, tierView, type RankTier } from "@/app/lib/rank";

// The ranks carousel: one tier at a time (stage + division track), a rail of
// all six to jump between, opened from the Arena's Your rank / next-rank bar
// (app/duel/page.tsx). All numbers come from app/lib/rank.ts tierView.
// Styles: .arena-tiers-* in app/globals.css.

const SWIPE_PX = 40;

// Emblem outlines in a 100×100 box, one shape per tier.
const polygon = (corners: number, radius: number, turn: number) =>
  `M${Array.from({ length: corners }, (_, i) => {
    const a = ((turn + (360 / corners) * i) * Math.PI) / 180;
    return `${(50 + radius * Math.cos(a)).toFixed(2)} ${(50 + radius * Math.sin(a)).toFixed(2)}`;
  }).join(" L")} Z`;
const star = (points: number, outer: number, inner: number) =>
  `M${Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 ? inner : outer;
    const a = ((-90 + (180 / points) * i) * Math.PI) / 180;
    return `${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`;
  }).join(" L")} Z`;

const EMBLEM: Record<RankTier, { d: string; textY: number }> = {
  bronze: { d: "M50 5 L89 17 V47 C89 71 72 87 50 96 C28 87 11 71 11 47 V17 Z", textY: 49 },
  silver: { d: polygon(6, 46, -90), textY: 50 },
  gold: { d: polygon(8, 46, -67.5), textY: 50 },
  platinum: { d: "M50 4 L96 50 L50 96 L4 50 Z", textY: 50 },
  diamond: { d: "M28 12 H72 L94 38 L50 92 L6 38 Z", textY: 43 },
  oracle: { d: star(12, 47, 37), textY: 50 },
};

const tierName = (tier: RankTier) => `${tier.charAt(0).toUpperCase()}${tier.slice(1)}`;

/** A tier's emblem: tinted shape, inner outline at 72%, optional centred text. Decorative unless `label` is set. */
function TierEmblem({ tier, text, locked, label }: { tier: RankTier; text?: string; locked?: boolean; label?: string }) {
  const fillId = useId();
  const { d, textY } = EMBLEM[tier];
  return (
    <svg
      viewBox="0 0 100 100"
      className={`arena-tiers-emblem${locked ? " is-locked" : ""}`}
      data-tier={tier}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".34" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".1" />
        </linearGradient>
      </defs>
      <g className="arena-tiers-emblem-shape">
        <path d={d} fill={`url(#${fillId})`} stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
        <path d={d} transform="translate(50 50) scale(.72) translate(-50 -50)" fill="none" stroke="currentColor" strokeOpacity=".55" strokeWidth="2" strokeLinejoin="round" />
      </g>
      {text && <text x="50" y={textY} textAnchor="middle" dominantBaseline="central">{text}</text>}
    </svg>
  );
}

const embers = (n: number) => n.toLocaleString("en-US");
/** The tier `by` steps from `tier`, stopping at Bronze / Oracle. */
const shift = (tier: RankTier, by: number) => RANK_TIERS[Math.min(RANK_TIERS.length - 1, Math.max(0, RANK_TIERS.indexOf(tier) + by))];

/** The carousel body; mounted per open so it always starts on your tier. */
function TierCarousel({ rank, points, onClose }: { rank: string; points: number; onClose: () => void }) {
  const yourTier = tierForRank(rank);
  const [tier, setTier] = useState<RankTier>(yourTier);
  const index = RANK_TIERS.indexOf(tier);
  const view = tierView(tier, rank, points);
  const yourIndex = RANK_TIERS.indexOf(yourTier);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  // Functional update, so the key listener below never reads a stale tier.
  const step = (by: number) => setTier((t) => shift(t, by));

  // ←/→ while the modal is open, wherever focus sits in it (a mouse swipe leaves it on the <dialog> itself).
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      step(event.key === "ArrowRight" ? 1 : -1);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const onPointerDown = (event: PointerEvent) => { swipe.current = { x: event.clientX, y: event.clientY }; };
  const onPointerUp = (event: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(event.clientY - start.y)) step(dx < 0 ? 1 : -1);
  };

  const last = view.markers.length - 1;
  const at = (i: number) => (last === 0 ? 0 : i / last);
  const isYours = view.relation === "yours";

  return (
    <div className="arena-tiers-panel" data-tier={tier}>
      <header className="arena-tiers-head">
        <h2 id="arena-tiers-title">Ranks</h2>
        <span className="arena-tiers-balance" aria-label={`${embers(points)} Embers`}>
          <EmberFlame className="arena-tiers-flame" decorative />
          <span className="arena-mono">{embers(points)}</span>
        </span>
        <button type="button" className="arena-tiers-icon-button" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </header>

      <div className="arena-tiers-body">
        <section className="arena-tiers-stage" aria-roledescription="carousel" aria-label="Tiers" onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => { swipe.current = null; }}>
          <button type="button" className="arena-tiers-arrow" onClick={() => step(-1)} disabled={index === 0} aria-label="Previous tier">
            <ChevronIcon left />
          </button>
          <div key={tier} className="arena-tiers-hero">
            <span className={`arena-tiers-hero-emblem${view.relation === "locked" ? " is-locked" : ""}`}>
              <TierEmblem tier={tier} text={view.emblemText} locked={view.relation === "locked"} label={`${view.name} emblem`} />
            </span>
            <p className="arena-tiers-eyebrow">{view.eyebrow}</p>
            <h3 className="arena-tiers-name">{view.name}</h3>
            <p className="arena-tiers-status">{view.status}</p>
          </div>
          <p className="sr-only" aria-live="polite">{`${view.name}. ${view.eyebrow}. ${view.status}.`}</p>
          <button type="button" className="arena-tiers-arrow" onClick={() => step(1)} disabled={index === RANK_TIERS.length - 1} aria-label="Next tier">
            <ChevronIcon />
          </button>
        </section>

        <section className="arena-tiers-card" aria-label={`${view.name} divisions`}>
          <div className="arena-tiers-track" style={{ "--fill": view.fill } as CSSProperties} aria-hidden="true">
            <span className="arena-tiers-line"><span className="arena-tiers-line-fill" /></span>
            {view.markers.map((marker, i) => (
              <span key={marker.rankName} className={`arena-tiers-marker is-${marker.state}`} style={{ "--at": at(i) } as CSSProperties}>
                {marker.numeral}
              </span>
            ))}
            {view.you !== null && <span className="arena-tiers-you" style={{ "--at": view.you } as CSSProperties} />}
          </div>
          <ol className="arena-tiers-stops">
            {view.markers.map((marker, i) => (
              <li
                key={marker.rankName}
                className={`${i === 0 ? "is-first" : i === last ? "is-last" : ""}${marker.state === "next" ? " is-next" : ""}`}
                style={{ "--at": at(i) } as CSSProperties}
                aria-current={marker.state === "current" ? "step" : undefined}
              >
                <span className="arena-mono">{embers(marker.at)}{marker.orMore ? "+" : ""}</span>
                <span className="arena-tiers-stop-name">{marker.rankName}</span>
              </li>
            ))}
          </ol>
          {view.extra.length > 0 && (
            <p className="arena-tiers-extra">
              <LockIcon className="arena-tiers-lock" />
              <span>Also needs {view.extra.join(" · ").toLowerCase()}</span>
            </p>
          )}
        </section>
      </div>

      <footer className="arena-tiers-foot">
        <nav className="arena-tiers-rail" aria-label="Jump to tier">
          {RANK_TIERS.map((railTier, i) => (
            <button
              key={railTier}
              type="button"
              className={`arena-tiers-rail-item${railTier === tier ? " is-selected" : ""}${i > yourIndex ? " is-locked" : ""}${railTier === yourTier ? " is-yours" : ""}`}
              data-tier={railTier}
              onClick={() => setTier(railTier)}
              aria-label={`View ${tierName(railTier)}`}
              aria-pressed={railTier === tier}
            >
              <TierEmblem tier={railTier} />
              <span className="arena-tiers-rail-name">{tierName(railTier)}</span>
            </button>
          ))}
        </nav>
        {isYours ? (
          <button type="button" className="arena-tiers-button" onClick={onClose}>Close</button>
        ) : (
          <button type="button" className="arena-tiers-button is-back" onClick={() => setTier(yourTier)}>Back to my rank</button>
        )}
      </footer>
    </div>
  );
}

/**
 * The ranks modal (native modal <dialog>): a bottom sheet on phones, a
 * centred ~480px card wider. Opens on your tier; arrows, the rail, a
 * horizontal swipe on the stage or ←/→ change the tier shown.
 */
export function RanksModal({ open, onClose, rank, points }: { open: boolean; onClose: () => void; rank: string; points: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="arena-tiers"
      aria-labelledby="arena-tiers-title"
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      {open && <TierCarousel rank={rank} points={points} onClose={onClose} />}
    </dialog>
  );
}
