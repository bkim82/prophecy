"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, ViewTransition, type CSSProperties, type ReactNode } from "react";
import { clampPulseStake, pulseMaxStake, PULSE_STAKE_STEP } from "@/lib/pulse";
import { WINDOW_MS } from "./feedConfig";
import { windowSlice } from "./MarketChart";
import PulseMatchChart, { type MatchChartMarker } from "./PulseMatchChart";
import PulseMovementAlert from "./PulseMovementAlert";
import { useStakeNudge } from "./PulseStakeStepper";
import RollingNumber, { TickArrow, useTick } from "./RollingNumber";
import type { PricePoint } from "./usePriceFeed";
import { RankSky } from "./RankBackgroundHost";
import { ARENA_LAUNCH_NAME, ARENA_LAUNCH_SHARE } from "./lib/arenaLaunch";
import { rankTier } from "./lib/rank";
import "./pulse-glass.css";

/**
 * The in-match Pulse screen, shared by solo/practice vs Sibyl
 * (app/duel/btc/pulse/page.tsx) and the multiplayer room
 * (app/duel/[market]/pulse/[matchId]/page.tsx). Pure presentation: each page
 * owns its game state and hands this the numbers. One slim top bar, the
 * scoreboard as the hero (you | seconds-left countdown ring |
 * the rival, each a tinted card with a big balance and a status line —
 * Sibyl's is whatever she last said, in quotes — then the purple-vs-amber
 * tug-of-war with the leader pill on its seam), the room's event bubble
 * (multiplayer), the chart (app/PulseMatchChart.tsx), then the controls and
 * the liquidation footnote — or, once settled, the full-screen result. Styles:
 * `.pm-*` in app/globals.css ("Pulse match screen").
 */

export type MatchSide = "long" | "short";
export type MatchChartMarkerInput = MatchChartMarker;
type FeedbackKind = "entry" | "exit" | "reverse" | "win" | "tick";

// A lead under this is a coin flip for events (shake, Sibyl's mood, the
// aria-live call); the line and card tint use cents.
const FLIP_THRESHOLD = 0.5;
const EVEN_THRESHOLD = 0.005;
// Within this share of the entry→liquidation distance, liquidation is "near".
const LIQ_NEAR_SHARE = 0.25;

export const matchUsd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "$0.00" at zero; otherwise signed with a real minus. */
export const matchSignedUsd = (n: number) =>
  Math.abs(n) < EVEN_THRESHOLD ? matchUsd(0) : `${n > 0 ? "+" : "−"}${matchUsd(Math.abs(n))}`;

const priceText = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));


export const liquidationPrice = (side: MatchSide, entry: number, leverage: number) =>
  side === "long" ? entry * (1 - 1 / leverage) : entry * (1 + 1 / leverage);

/** "1", "0.1", "0.01" — how far price moves to wipe the stake at this leverage. */
const liqPercent = (leverage: number) => `${Number((100 / leverage).toPrecision(2))}`;

const sideWord = (side: MatchSide) => (side === "long" ? "Long" : "Short");

/** Per-coin full name, beside the ticker in the top-bar chip. */
const MARKET_NAME: Record<string, string> = { btc: "Bitcoin", eth: "Ethereum", nvda: "Nvidia", ant: "Anthropic", doge: "Dogecoin", hype: "Hyperliquid" };

/** Win streak per browser, keyed by mode; counted once per round id. */
export function useWinStreak(storageKey: string, result: { id: string; won: boolean } | null) {
  const [streak, setStreak] = useState(0);
  useEffect(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem(storageKey) ?? "null") as { count?: number } | null;
      setStreak(raw?.count ?? 0);
    } catch {
      // Storage blocked: the badge just stays hidden.
    }
  }, [storageKey]);
  const id = result?.id ?? null;
  const won = result?.won ?? false;
  useEffect(() => {
    if (id === null) return;
    try {
      const raw = JSON.parse(window.localStorage.getItem(storageKey) ?? "null") as { count?: number; lastId?: string } | null;
      if (raw?.lastId === id) return setStreak(raw.count ?? 0);
      const count = won ? (raw?.count ?? 0) + 1 : 0;
      window.localStorage.setItem(storageKey, JSON.stringify({ count, lastId: id }));
      setStreak(count);
    } catch {
      setStreak((count) => (won ? count + 1 : 0));
    }
  }, [storageKey, id, won]);
  return streak;
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export function FlameGlyph({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={Math.round(size * 1.17)} viewBox="0 0 12 14" aria-hidden="true">
      <path d="M6 0C6 4 1 5 1 9a5 5 0 0 0 10 0C11 5 6 4 6 0z" fill="#F5A55A" />
    </svg>
  );
}

type Mood = "neutral" | "smug" | "frown";

/** Sibyl's face: neutral before entry, smug when she leads, a frown when she trails. */
function SibylFace({ mood, size = 22 }: { mood: Mood; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      {mood === "smug" ? (
        <>
          <path d="M6.5 10h3.5M14 10h3.5" />
          <path d="M8 15.2c3 2.2 6 1.8 8.6-1.6" />
        </>
      ) : (
        <>
          <circle cx="8.5" cy="10" r="1" fill="currentColor" />
          <circle cx="15.5" cy="10" r="1" fill="currentColor" />
          <path d={mood === "frown" ? "M8 17c2.5-2.5 5.5-2.5 8 0" : "M8 15.5h8"} />
        </>
      )}
    </svg>
  );
}

type Tone = "lead" | "trail" | "even";

/** Result-screen identity disc. Without `size` the CSS sizes it. */
function Avatar({ who, tone, mood, initial, size }: { who: "you" | "sibyl" | "player"; tone: Tone; mood?: Mood; initial?: string; size?: number }) {
  return (
    <span className={`pm-avatar is-${who} is-${tone}`} style={size ? { width: size, height: size } : undefined} aria-hidden="true">
      {who === "you" ? "Y" : who === "sibyl" ? <SibylFace mood={mood ?? "neutral"} /> : initial ?? "?"}
    </span>
  );
}

/** Sibyl's eye: a white almond, dark brown iris, a small catchlight. */
function SibylEye() {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
      <path d="M3 17C8 9.5 12.5 7 17 7s9 2.5 14 10c-5 7.5-9.5 10-14 10S8 24.5 3 17z" fill="#FFFFFF" />
      <circle cx="17" cy="17" r="6.6" fill="#4A2410" />
      <circle cx="17" cy="17" r="3" fill="#1E0D04" />
      <circle cx="19.4" cy="14.6" r="1.7" fill="#FFFFFF" />
    </svg>
  );
}

/**
 * The duel row's glass sphere: violet "Y" for you, amber with Sibyl's eye (or
 * an opponent's initial). With a `rank` ("Gold II") it sits in a tier-colored
 * ring with the division numeral on the ring's bottom edge (.lg-rank-ring in
 * app/pulse-glass.css); a bare tier ("Oracle") gets the ring alone.
 */
function GlassAvatar({ who, initial, tone, rank }: { who: "you" | "sibyl" | "player"; initial?: string; tone: Tone; rank?: string | null }) {
  const avatar = (
    <span className={`lg-avatar is-${who === "you" ? "you" : "rival"} is-${tone}`} aria-hidden="true">
      {who === "you" ? "Y" : who === "sibyl" ? <SibylEye /> : initial ?? "?"}
    </span>
  );
  const tier = rankTier(rank ?? undefined);
  if (!rank || !tier) return avatar;
  const division = rank.split(" ")[1];
  return (
    <span className="lg-rank-ring" data-tier={tier} title={rank}>
      {avatar}
      {division && <span className="lg-rank-division" aria-hidden="true">{division}</span>}
      <span className="sr-only">{rank}</span>
    </span>
  );
}

/** "$1,234" + ".56": digits roll like the price readout, cents at half opacity, a caret flags each move. */
function GlassBalance({ text, value }: { text: string; value: number }) {
  const dot = text.lastIndexOf(".");
  return (
    <span className="lg-balance lg-mono">
      <span className="lg-balance-num">
        {dot < 0 ? <RollingNumber value={text} numeric={value} /> : <>
          <RollingNumber value={text.slice(0, dot)} numeric={value} />
          <RollingNumber value={text.slice(dot)} numeric={value} className="lg-cents" />
        </>}
      </span>
      <TickArrow value={value} />
    </span>
  );
}

type ClockTone = "calm" | "warn" | "urgent";

/** 132px glass lens: a lime ring that depletes with the clock around bold digits; yellow from 15s, red from 5s. */
function LensTimer({ seconds, total, caption, tone }: { seconds: number; total: number; caption: string; tone: ClockTone }) {
  const shown = Math.max(0, seconds);
  const left = total > 0 ? clamp(shown / total, 0, 1) : 0;
  return (
    <div className={`lg-timer glass is-${tone}`} role="timer" aria-label={`${shown} ${caption}`}>
      <svg className="lg-timer-ring" viewBox="0 0 120 120" aria-hidden="true">
        <circle className="lg-timer-track" cx="60" cy="60" r="55" />
        <circle className="lg-timer-arc" cx="60" cy="60" r="55" pathLength="100" strokeDasharray="100" strokeDashoffset={100 * (1 - left)} transform="rotate(-90 60 60)" />
      </svg>
      {/* Final seconds: a ring ripples out on each tick. */}
      {tone === "urgent" && shown > 0 && <span key={`ripple-${shown}`} className="pm-timer-ripple" aria-hidden="true" />}
      <span className="lg-timer-face" aria-hidden="true">
        {/* Re-keyed each second, so every tick drops in. */}
        <span key={shown} className="lg-timer-num">{shown}</span>
        <span className="lg-timer-caption lg-mono">{caption}</span>
      </span>
    </div>
  );
}

/** "$100", or "$12.50" when it isn't whole. */
const payoutText = (n: number) =>
  `$${n.toLocaleString("en-US", Number.isInteger(n) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const stakeText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * The stake pill: [−] [$ field] [+]. The field is a real text input (numbers
 * only, two decimals); clicking anywhere in the recessed field that isn't the
 * input puts the caret after the number. Always clamped into [0, available
 * cash] by clampPulseStake; −/+ step by PULSE_STAKE_STEP.
 */
function StakePill({ stake, disabled }: { stake: MatchControls["stake"]; disabled: boolean }) {
  // Raw text while typing, so "12." isn't reformatted mid-keystroke.
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const max = pulseMaxStake(stake.available);
  const nudge = useStakeNudge();
  const set = (next: number) => {
    setDraft(null);
    const clamped = clampPulseStake(next, stake.available);
    if (clamped !== stake.value) nudge.bump(clamped > stake.value ? "up" : "down");
    stake.onChange(clamped);
  };
  const text = draft ?? stakeText(stake.value);
  return (
    <div className={`lg-stake glass lg-press-none${disabled ? " is-disabled" : ""}`}>
      <button type="button" className="lg-round-btn" disabled={disabled || stake.value <= 0} onClick={() => set(stake.value - PULSE_STAKE_STEP)} aria-label={`Decrease stake by $${PULSE_STAKE_STEP}`}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </button>
      <label
        className="lg-stake-field"
        onClick={(event) => {
          const input = inputRef.current;
          if (!input || input.disabled || event.target === input) return;
          // Instead of the label's own focus (caret placement varies by browser): caret after the number.
          event.preventDefault();
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }}
      >
        <span className="lg-stake-prefix lg-mono" aria-hidden="true">$</span>
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          aria-label="Stake amount in dollars"
          className={`lg-stake-input lg-mono ${nudge.className}`}
          disabled={disabled}
          value={text}
          // Mono digits, so the field hugs the number.
          style={{ width: `${Math.max(2, text.length) + 0.5}ch` }}
          onChange={(event) => {
            const [whole, ...rest] = event.target.value.replace(/[^\d.]/g, "").split(".");
            const clean = rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
            const typed = Number(clean) || 0;
            const next = clampPulseStake(typed, stake.available);
            if (next < typed) nudge.cap();
            setDraft(next < typed ? stakeText(next) : clean);
            stake.onChange(next);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
          }}
          onBlur={() => setDraft(null)}
        />
      </label>
      <button type="button" className="lg-round-btn" disabled={disabled || stake.value >= max} onClick={() => set(stake.value + PULSE_STAKE_STEP)} aria-label={`Increase stake by $${PULSE_STAKE_STEP}`}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M8 3v10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </button>
    </div>
  );
}

/** Segmented leverage control: one segment per option the page offers; the pick is a small amber glass bubble. */
function LeverageSegments({ value, options, onChange, disabled, label, className = "" }: { value: number; options: readonly number[]; onChange: (leverage: number) => void; disabled: boolean; label: string; className?: string }) {
  return (
    <div className={`lg-segments ${className}${disabled ? " is-disabled" : ""}`} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className={`lg-seg lg-mono${option === value ? " is-on" : ""}`}
          aria-pressed={option === value}
          disabled={disabled}
          onClick={() => onChange(option)}
        >
          {option}×
        </button>
      ))}
    </div>
  );
}

/** The flip's leverage starts here on every position, whatever it opened at. */
const FLIP_BASE_LEVERAGE = 100;

/**
 * Flip — leverage segments over a Close-style pill in the new side's colours:
 * "Flip to Short" + "100× · out <liq>". The segment picks the new side's
 * leverage, the button flips at it. Keyed per position by the caller, so each
 * starts at 100×.
 */
function FlipControl({ position, options, price, disabled, onFlip }: { position: MatchPosition; options: readonly number[]; price: number | null; disabled: boolean; onFlip: (leverage: number) => void }) {
  const [leverage, setLeverage] = useState(FLIP_BASE_LEVERAGE);
  const target = position.side === "long" ? "short" : "long";
  return (
    <div className={`lg-flip is-${target}`}>
      <LeverageSegments value={leverage} options={options} onChange={setLeverage} disabled={disabled} label="Leverage for the flip" className="glass lg-flip-lev" />
      <button type="button" className={`lg-trade is-flip is-${target}`} disabled={disabled} onClick={() => onFlip(leverage)}>
        <span className="lg-trade-main">
          <TrendIcon dir={target === "long" ? "up" : "down"} />
          <span className="lg-trade-title">Flip to {sideWord(target)}</span>
        </span>
        {/* The new side enters at the live price, so its knockout moves with it. */}
        <span className="lg-trade-sub lg-mono">
          {leverage}×{price !== null && <> · out {priceText(liquidationPrice(target, price, leverage))}</>}
        </span>
      </button>
    </div>
  );
}

function TrendIcon({ dir }: { dir: "up" | "down" }) {
  return (
    <svg className="lg-trade-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === "up" ? "M3 17l6-6 4 4 8-8M15 7h6v6" : "M3 7l6 6 4-4 8 8M15 17h6v-6"} />
    </svg>
  );
}

export type MatchPosition = {
  side: MatchSide;
  entryPrice: number;
  leverage: number;
  /** Local ms it opened (the chart's entry line starts here). */
  openedAt: number;
  /** Live P&L of this position. */
  pnl: number;
  /** Already worth −stake; the close is pending. */
  liquidated: boolean;
};

export type MatchControls = {
  /** waiting: no round yet (lobby / pre-round); settling: the bell rang. */
  state: "setup" | "open" | "settling" | "waiting";
  /** The typed stake pill (StakePill); `available` caps it. */
  stake: { value: number; available: number; onChange: (stake: number) => void };
  leverage: number;
  leverageOptions: readonly number[];
  onLeverage: (leverage: number) => void;
  canEdit: boolean;
  canEnter: boolean;
  onEnter: (side: MatchSide) => void;
  /** Replaces the "<lev>× · out at N% against you" helper (waiting, busted, no feed). */
  hint: string | null;
  canManage: boolean;
  onClose: () => void;
  /** Reverse into the other side at this leverage (FlipControl's pick). */
  onFlip: (leverage: number) => void;
  /** Positions stacked from the mini dock beyond the one shown. */
  extraOpen?: number;
  notice?: string | null;
  error?: string | null;
  footer?: ReactNode;
};

/** A dollar figure that rolls its digits and glows green/red on each move. */
function LiveUsd({ value, text, className }: { value: number; text: string; className: string }) {
  const { dir, gen } = useTick(value);
  const flash = gen > 0 ? ` tick-flash is-${dir}${gen % 2 ? " is-odd" : ""}` : "";
  return <RollingNumber value={text} numeric={value} className={`${className}${flash}`} />;
}

function Controls({ controls, position, price }: { controls: MatchControls; position: MatchPosition | null; price: number | null }) {
  const [pressed, setPressed] = useState<MatchSide | null>(null);
  const press = (side: MatchSide) => {
    setPressed(side);
    controls.onEnter(side);
    window.setTimeout(() => setPressed(null), 160);
  };
  const messages = (
    <>
      {controls.notice && <p className="lg-notice" role="status">{controls.notice}</p>}
      {controls.error && <p className="lg-notice" role="alert">{controls.error}</p>}
      {controls.footer && <div className="lg-footer">{controls.footer}</div>}
    </>
  );
  const liqBoth = price !== null
    ? <>liq <span className="lg-mono">{priceText(liquidationPrice("long", price, controls.leverage))}</span> long · <span className="lg-mono">{priceText(liquidationPrice("short", price, controls.leverage))}</span> short</>
    : null;

  if (controls.state === "settling") {
    return (
      <section className="lg-controls is-settling" aria-label="Round ending">
        <p className="lg-settling">Time! Locking the final price…</p>
        {messages}
      </section>
    );
  }

  if (controls.state === "open" && position) {
    const up = position.pnl >= 0;
    const liq = liquidationPrice(position.side, position.entryPrice, position.leverage);
    const near = price !== null && isNearLiq(position, price);
    return (
      <section className="lg-controls is-open" aria-label="Your position">
        <div className="lg-row is-manage">
          <FlipControl
            key={`${position.openedAt}-${position.side}`}
            position={position}
            options={controls.leverageOptions}
            price={price}
            disabled={!controls.canManage || position.liquidated}
            onFlip={(leverage) => {
              // The next setup starts from the leverage you flipped at.
              controls.onLeverage(leverage);
              controls.onFlip(leverage);
            }}
          />
          <button
            type="button"
            className={`lg-trade is-close ${up ? "is-long" : "is-short"}`}
            disabled={!controls.canManage || position.liquidated}
            onClick={controls.onClose}
          >
            <span className="lg-trade-main">
              <TrendIcon dir={up ? "up" : "down"} />
              <span className="lg-trade-title">{position.liquidated ? "Liquidated" : "Close & lock it"}</span>
            </span>
            <LiveUsd value={position.pnl} text={matchSignedUsd(position.pnl)} className="lg-trade-sub lg-mono is-pnl" />
          </button>
        </div>
        <div className={`lg-liq glass${near || position.liquidated ? " is-near" : ""}`} role="status">
          <span>Liq <span className="lg-mono">{priceText(liq)}</span></span>
          <span className="lg-liq-state">{position.liquidated ? "hit" : near ? "close!" : "safe"}</span>
        </div>
        <p className="lg-foot lg-mono">
          {sideWord(position.side)} {position.leverage}× from {priceText(position.entryPrice)} · out at {liqPercent(position.leverage)}% against you
          {" · "}liq {priceText(liq)}
          {controls.extraOpen ? <> · +{controls.extraOpen} more open — Close acts on the newest</> : null}
        </p>
        {messages}
      </section>
    );
  }

  return (
    <section className="lg-controls is-setup" aria-label="Place a trade">
      <div className="lg-row is-picks">
        {/* Visible captions only; the pill and the segment group carry their own accessible names. */}
        <div className="lg-pick">
          <span className="lg-pick-label" aria-hidden="true">Stake</span>
          <StakePill stake={controls.stake} disabled={!controls.canEdit} />
        </div>
        <div className="lg-pick">
          <span className="lg-pick-label" aria-hidden="true">Leverage</span>
          <LeverageSegments
            value={controls.leverage}
            options={controls.leverageOptions}
            onChange={controls.onLeverage}
            disabled={!controls.canEdit}
            label="Leverage"
            className="glass lg-leverage"
          />
        </div>
      </div>
      <div className="lg-row is-sides">
        {(["long", "short"] as const).map((side) => (
          <button
            key={side}
            type="button"
            disabled={!controls.canEnter}
            onPointerDown={(event) => {
              if (event.button === 0) press(side);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                press(side);
              }
            }}
            className={`lg-trade is-${side}${pressed === side ? " is-pressed" : ""}`}
          >
            <span className="lg-trade-main">
              <TrendIcon dir={side === "long" ? "up" : "down"} />
              <span className="lg-trade-title">{sideWord(side)}</span>
            </span>
            {/* What a 1% move your way pays at this stake and leverage. */}
            <span className="lg-trade-sub lg-mono">+{payoutText(controls.stake.value * controls.leverage / 100)} / {side === "long" ? "+" : "−"}1%</span>
          </button>
        ))}
      </div>
      <p className="lg-foot lg-mono">
        {controls.hint ?? `${controls.leverage}× · out at ${liqPercent(controls.leverage)}% against you`}
        {liqBoth && <> · {liqBoth}</>}
      </p>
      {messages}
    </section>
  );
}

function isNearLiq(position: MatchPosition, price: number) {
  const liq = liquidationPrice(position.side, position.entryPrice, position.leverage);
  const distance = Math.abs(position.entryPrice - liq);
  const losing = position.side === "long" ? price < position.entryPrice : price > position.entryPrice;
  return losing && Math.abs(price - liq) <= distance * LIQ_NEAR_SHARE;
}

function useCountUp(target: number, reduced: boolean, ms = 1100) {
  const [value, setValue] = useState(reduced ? target : 0);
  useEffect(() => {
    if (reduced) return setValue(target);
    let frame = 0;
    const start = performance.now();
    const step = (time: number) => {
      const k = clamp((time - start) / ms, 0, 1);
      setValue(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, reduced, ms]);
  return value;
}

/** "134.70→.77" when the whole-number part matches, else both in full. */
const entryExitText = (entry: number, exit: number) => {
  const a = priceText(entry);
  const b = priceText(exit);
  const [aInt] = a.split(".");
  const [bInt, bDec] = b.split(".");
  return aInt === bInt ? `${a}→.${bDec}` : `${a}→${b}`;
};

const heldText = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 100 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

export type MatchResult = {
  outcome: "win" | "loss" | "tie";
  /** The big number: payout on a win (orange), your final P&L otherwise. */
  hero: { value: number; format: (n: number) => string; icon?: ReactNode };
  /** Under the hero: "practice payout · beat Sibyl by $7.40". */
  caption: ReactNode;
  /** What decided it, shown on a loss. */
  story: string | null;
  you: { side: MatchSide | null; leverage: number | null; pnl: number };
  rival: { side: MatchSide | null; leverage: number | null; pnl: number };
  lastTrade: { entry: number; exit: number } | null;
  taunt: string | null;
  rematch: ReactNode;
  /** Win only: what Share posts. */
  shareText: string | null;
  /** Practice only: where real matches start. */
  playForRealHref?: string;
  /** Replaces the "Play for real" / "Back to lobby" link (the tutorial's Rematch). */
  secondary?: ReactNode;
  extra?: ReactNode;
};

type Stats = { bestTick: number | null; holdMs: number };

function ResultView({
  result, stats, streak, rivalName, rivalKind, rivalInitial, backHref,
}: {
  result: MatchResult;
  stats: Stats;
  streak: number;
  rivalName: string;
  rivalKind: "sibyl" | "player";
  rivalInitial: string;
  backHref: string;
}) {
  const reduced = usePrefersReducedMotion();
  const shown = useCountUp(result.hero.value, reduced);
  const [shared, setShared] = useState<"idle" | "copied" | "failed">("idle");
  const win = result.outcome === "win";
  const loss = result.outcome === "loss";
  const confetti = useMemo(() => {
    if (!win) return [];
    const colors = ["#F5B26B", "#9B7BF7", "#4BEA97", "#FF8A95", "#FFF3DF", "#8EA2F5"];
    return Array.from({ length: 36 }, (_, i) => {
      const w = 5 + Math.round(Math.random() * 5);
      return {
        id: i,
        style: {
          left: `${Math.round(Math.random() * 100)}%`,
          top: `${Math.round(Math.random() * 40) - 8}%`,
          width: w,
          height: Math.random() > 0.5 ? w : w * 2,
          borderRadius: Math.random() > 0.7 ? "50%" : 2,
          background: colors[i % colors.length],
          animationDelay: `-${(Math.random() * 3.2).toFixed(2)}s`,
          animationDuration: `${(2.6 + Math.random() * 1.6).toFixed(2)}s`,
        },
      };
    });
  }, [win]);

  const share = async () => {
    if (!result.shareText) return;
    const url = `${window.location.origin}/duel`;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ text: result.shareText, url });
        return;
      }
      await navigator.clipboard.writeText(`${result.shareText} ${url}`);
      setShared("copied");
    } catch (reason) {
      // Dismissing the share sheet isn't a failure.
      if (reason instanceof Error && reason.name === "AbortError") return;
      setShared("failed");
    }
  };

  const stamp = win ? "YOU WIN" : loss ? `${rivalName.toUpperCase()} WINS` : "DRAW";
  const heroTone = win ? "is-win" : loss ? "is-loss" : "is-tie";
  const youTone = win ? "lead" : loss ? "trail" : "even";
  const rivalTone = loss ? "lead" : win ? "trail" : "even";
  const row = (name: string, avatar: ReactNode, info: MatchResult["you"]) => (
    <div className="pm-result-row">
      {avatar}
      <span className="pm-result-name">
        {name}
        <span>{info.side ? ` · ${sideWord(info.side)}${info.leverage ? ` ${info.leverage}×` : ""}` : " · no trade"}</span>
      </span>
      <span className={`pm-num pm-result-pnl ${info.pnl > EVEN_THRESHOLD ? "is-up" : info.pnl < -EVEN_THRESHOLD ? "is-down" : ""}`}>
        {matchSignedUsd(info.pnl)}
      </span>
    </div>
  );

  return (
    <section className={`pm-result is-${result.outcome}`} aria-label="Match result">
      {win && (
        <div className="pm-result-fx" aria-hidden="true">
          <svg className="pm-rays" width="560" height="560" viewBox="-280 -280 560 560">
            <g fill="#F5B26B">
              {Array.from({ length: 12 }, (_, i) => (
                <path key={i} d="M0 0 L-18 -280 L18 -280 Z" transform={`rotate(${i * 30})`} />
              ))}
            </g>
          </svg>
          {confetti.map((piece) => <span key={piece.id} className="pm-confetti" style={piece.style} />)}
        </div>
      )}

      <div className="pm-result-hero">
        {win ? (
          <svg width="64" height="56" viewBox="0 0 64 56" aria-hidden="true">
            <path d="M6 46 L2 12 L18 26 L32 4 L46 26 L62 12 L58 46 Z" fill="#F5B26B" stroke="#FFE0B0" strokeWidth="2" strokeLinejoin="round" />
            <rect x="6" y="48" width="52" height="6" rx="3" fill="#F5A55A" />
            <circle cx="32" cy="30" r="5" fill="#FFF3DF" />
          </svg>
        ) : (
          <Avatar
            who={loss ? (rivalKind === "sibyl" ? "sibyl" : "player") : "you"}
            tone={loss ? "lead" : "even"}
            mood={loss ? "smug" : "neutral"}
            initial={rivalInitial}
            size={56}
          />
        )}
        <h1 className="pm-stamp">{stamp}</h1>
        <p
          className={`pm-result-amount pm-num ${heroTone}`}
          // 72px, shrunk so the final figure (plus icon) fits the column.
          style={{ fontSize: `min(72px, calc((min(100vw, 560px) - 48px) / ${(result.hero.format(result.hero.value).length + (result.hero.icon ? 1 : 0)) * 0.62}))` }}
        >
          {result.hero.icon}
          {result.hero.format(shown)}
        </p>
        <p className="pm-result-caption">{result.caption}</p>
        {streak >= 2 && (
          <p className="pm-result-streak">
            <FlameGlyph size={14} /> {streak} wins in a row
          </p>
        )}
        {loss && result.story && <p className="pm-result-story">{result.story}</p>}
      </div>

      <div className="pm-result-card">
        {row("You", <Avatar who="you" tone={youTone} size={34} />, result.you)}
        {row(
          rivalName,
          <Avatar who={rivalKind === "sibyl" ? "sibyl" : "player"} tone={rivalTone} mood={loss ? "smug" : win ? "frown" : "neutral"} initial={rivalInitial} size={34} />,
          result.rival,
        )}
        <div className="pm-result-stats">
          <div>
            <span>Best tick</span>
            <strong className={`pm-num${stats.bestTick ? " is-up" : ""}`}>{stats.bestTick ? matchSignedUsd(stats.bestTick) : "—"}</strong>
          </div>
          <div>
            <span>Held</span>
            <strong className="pm-num">{heldText(stats.holdMs)}</strong>
          </div>
          <div>
            <span>Entry → exit</span>
            <strong className="pm-num is-small">{result.lastTrade ? entryExitText(result.lastTrade.entry, result.lastTrade.exit) : "—"}</strong>
          </div>
        </div>
      </div>

      {result.taunt && (
        <div className="pm-bubble-row">
          <p className={`pm-bubble${rivalKind === "sibyl" ? " is-sibyl" : ""}`}>
            {rivalKind === "sibyl" && <strong>Sibyl:</strong>} {result.taunt}
          </p>
        </div>
      )}

      {result.extra}

      <div className="pm-result-actions">
        {result.rematch}
        <div className="pm-controls-row">
          {win && result.shareText ? (
            <button type="button" className="pm-secondary is-share" onClick={() => void share()}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13" />
              </svg>
              {shared === "copied" ? "Link copied" : shared === "failed" ? "Couldn't share" : "Share win"}
            </button>
          ) : null}
          {result.secondary ?? (result.playForRealHref ? (
            <Link href={result.playForRealHref} className="pm-secondary">Play for real</Link>
          ) : (
            <Link href={backHref} className="pm-secondary">Back to lobby</Link>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---- Liquid-glass live screen helpers (styles: app/pulse-glass.css) ---- */

/** The big live price (content, not glass): pair, price, and under it the change since the window's first tick. */
function PriceReadout({ points, now, frozen, price, marketLabel, feedLive }: { points: PricePoint[]; now: number; frozen: boolean; price: number | null; marketLabel: string; feedLive: boolean }) {
  const last = points.at(-1);
  const t1 = last ? (frozen ? last.t : Math.max(now, last.t)) : now;
  const visible = windowSlice(points, t1 - WINDOW_MS);
  const first = visible[0]?.p ?? null;
  // Until the first trade lands, the chart's head stands in, so the readout never opens on a dash.
  const shown = price ?? last?.p ?? null;
  const change = shown !== null && first ? ((shown - first) / first) * 100 : null;
  return (
    <section className="lg-readout" aria-label={`${marketLabel} price`}>
      <p className="lg-readout-pair lg-mono">
        <span className={`lg-live-dot${feedLive ? " is-live" : ""}`} aria-hidden="true" />
        {marketLabel} / USD
      </p>
      <div className="lg-readout-row">
        {shown === null ? (
          <span className="lg-readout-price lg-mono">—</span>
        ) : (
          <>
            <RollingNumber value={priceText(shown)} numeric={shown} rollIn className="lg-readout-price lg-mono" />
            <TickArrow value={shown} />
          </>
        )}
        {change !== null && (
          <span className={`lg-readout-change lg-mono ${change >= 0 ? "is-up" : "is-down"}`}>
            {/* SVG, not ▲/▼: those fall back to an oversized glyph in the mono font. */}
            <svg className="lg-readout-dir" viewBox="0 0 10 10" aria-hidden="true">
              <path d={change >= 0 ? "M5 1.5L9.5 8.5H0.5Z" : "M5 8.5L9.5 1.5H0.5Z"} fill="currentColor" />
            </svg>
            {change >= 0 ? "+" : "−"}{Math.abs(change).toFixed(2)}%
          </span>
        )}
      </div>
    </section>
  );
}


export type MatchScreenProps = {
  /** Changes per round; resets the lead scale and the round stats. */
  roundKey: string | number;
  market: string;
  marketLabel: string;
  /** Mode pills in the top bar, e.g. ["PRACTICE", "PULSE · 60s"]; the last one is lit. */
  modeTag: ReactNode | ReactNode[];
  /** "ROUND 1 / 3" before the mute button; omitted for single rounds. */
  round?: { n: number; of: number };
  feedLive: boolean;
  streak: number;
  sound: { muted: boolean; toggle: () => void; play: (kind: FeedbackKind) => void };
  backHref: string;
  /** Set when "back" is a step inside the page (the tutorial): a button instead of the backHref link. */
  onBack?: () => void;
  /** Total the 5% movement alert watches (app/PulseMovementAlert.tsx). */
  alertTotal: number;
  /** Before the first entry of the round: neutral face, "make your call". */
  roundStarted: boolean;
  you: { equity: number; pnl: number; position: MatchPosition | null; rank?: string | null };
  rival: {
    name: string;
    kind: "sibyl" | "player";
    initial: string;
    /** "Gold II": rings their avatar in the tier color with the division numeral. Omit for no ring (Sibyl). */
    rank?: string | null;
    equity: number;
    pnl: number;
    /** null hides it: Sibyl before her entry, a human opponent until settle. */
    side: MatchSide | null;
    /** Sibyl's latest line: her status under her balance (re-keyed per line). */
    line?: { text: string; key: number } | null;
  };
  /** caption reads after the number: "seconds left", "to start". */
  timer: {
    seconds: number;
    caption: string;
    /** Counting down a live round (the 15s/5s beeps). */
    live: boolean;
    /** What a full ring is (the round length); default 60. */
    total?: number;
  };
  /** The room's event line (multiplayer), floated under the scoreboard. */
  bubble: { text: string; key: number } | null;
  chart: { points: PricePoint[]; now: number; frozen: boolean; price: number | null; markers: MatchChartMarker[] };
  controls: MatchControls;
  result: MatchResult | null;
};

export default function MatchScreen(props: MatchScreenProps) {
  const { roundKey, market, marketLabel, modeTag, round, feedLive, streak, sound, backHref, onBack, alertTotal, roundStarted, you, rival, timer, bubble, chart, controls, result } = props;
  const position = you.position;
  const inPosition = position !== null;
  const leadDelta = you.pnl - rival.pnl;

  // Largest lead this round scales the tug-of-war.
  const maxLeadRef = useRef({ key: roundKey, value: 1 });
  if (maxLeadRef.current.key !== roundKey) maxLeadRef.current = { key: roundKey, value: 1 };
  maxLeadRef.current.value = Math.max(maxLeadRef.current.value, Math.abs(leadDelta));
  const share = clamp(50 + (leadDelta / maxLeadRef.current.value) * 50, 4, 96);

  const leadSide: "you" | "rival" | "tie" = leadDelta > FLIP_THRESHOLD ? "you" : leadDelta < -FLIP_THRESHOLD ? "rival" : "tie";
  const display: "you" | "rival" | "even" = leadDelta >= EVEN_THRESHOLD ? "you" : leadDelta <= -EVEN_THRESHOLD ? "rival" : "even";
  const youTone: Tone = display === "you" ? "lead" : display === "rival" ? "trail" : "even";
  const rivalTone: Tone = display === "rival" ? "lead" : display === "you" ? "trail" : "even";

  const clockLive = timer.live && timer.seconds > 0 && !result;
  // The rank sky (app/RankBackgroundHost.tsx) goes calm while the round is live:
  // the clock is running or you hold a position. Full spectacle again at the result.
  const roundLive = !result && (clockLive || inPosition);
  const clockTone: ClockTone = !clockLive ? "calm" : timer.seconds <= 5 ? "urgent" : timer.seconds <= 15 ? "warn" : "calm";
  const nearLiq = position !== null && chart.price !== null && !result && (position.liquidated || isNearLiq(position, chart.price));
  const [shaking, setShaking] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  // The chart is the full-screen background; its price range fits the open gap
  // (.lg-spacer) between the readout and the controls, measured here — before
  // paint, so the first frame (the lobby's zoom-in lands on it) already has it.
  const screenRef = useRef<HTMLElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  const [band, setBand] = useState<{ top: number; bottom: number } | null>(null);
  const settled = result !== null;
  useLayoutEffect(() => {
    const screen = screenRef.current;
    const spacer = spacerRef.current;
    if (settled || !screen || !spacer || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const a = screen.getBoundingClientRect();
      const b = spacer.getBoundingClientRect();
      const top = Math.round(b.top - a.top + 16);
      const bottom = Math.round(b.bottom - a.top - 16);
      setBand((prev) => (prev && prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(screen);
    observer.observe(spacer);
    return () => observer.disconnect();
  }, [settled]);

  // Lead flips: a quick shake and a screen-reader call.
  const prevLeadRef = useRef(leadSide);
  useEffect(() => {
    const prev = prevLeadRef.current;
    prevLeadRef.current = leadSide;
    if (prev === leadSide || leadSide === "tie" || !roundStarted || result) return;
    setShaking(true);
    const id = window.setTimeout(() => setShaking(false), 450);
    setAnnouncement(leadSide === "you" ? `You took the lead from ${rival.name}.` : `${rival.name} took the lead.`);
    return () => window.clearTimeout(id);
    // Once per flip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadSide]);

  // Tick sound with each beep, once per second from 15s.
  const beeping = clockTone !== "calm";
  useEffect(() => {
    if (beeping) sound.play("tick");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beeping ? timer.seconds : null]);

  // Round stats for the result card: best single tick while holding, time held.
  const statsRef = useRef({ key: roundKey, best: null as number | null, prevPnl: null as number | null, holdMs: 0, heldSince: null as number | null });
  if (statsRef.current.key !== roundKey) statsRef.current = { key: roundKey, best: null, prevPnl: null, holdMs: 0, heldSince: null };
  useEffect(() => {
    const stats = statsRef.current;
    if (inPosition && stats.heldSince === null) stats.heldSince = Date.now();
    if (!inPosition && stats.heldSince !== null) {
      stats.holdMs += Date.now() - stats.heldSince;
      stats.heldSince = null;
    }
  }, [inPosition]);
  useEffect(() => {
    const stats = statsRef.current;
    if (!inPosition || result) {
      stats.prevPnl = null;
      return;
    }
    if (stats.prevPnl !== null) {
      const delta = you.pnl - stats.prevPnl;
      if (delta > 0 && (stats.best === null || delta > stats.best)) stats.best = delta;
    }
    stats.prevPnl = you.pnl;
  }, [you.pnl, inPosition, result]);

  const [finalStats, setFinalStats] = useState<Stats>({ bestTick: null, holdMs: 0 });
  const outcome = result?.outcome ?? null;
  useEffect(() => {
    if (!outcome) return;
    const stats = statsRef.current;
    setFinalStats({ bestTick: stats.best, holdMs: stats.holdMs + (stats.heldSince !== null ? Date.now() - stats.heldSince : 0) });
    if (outcome === "win") sound.play("win");
    const gap = matchUsd(Math.abs(leadDelta));
    setAnnouncement(outcome === "win" ? `You win. You beat ${rival.name} by ${gap}.` : outcome === "loss" ? `${rival.name} wins by ${gap}.` : "Draw. Dead even at the bell.");
    // Once per result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcome]);

  const youBal = matchUsd(Math.max(0, you.equity));
  const rivalBal = matchUsd(Math.max(0, rival.equity));
  const youPct = Math.round(share);
  const marketName = MARKET_NAME[market] ?? null;
  const tags = Array.isArray(modeTag) ? modeTag : [modeTag];
  // The seam pill: who leads and by how much of the bar; the dollar gap is for screen readers.
  const gap = matchUsd(Math.abs(leadDelta));
  const pillSpoken = display === "even" ? "Dead even" : display === "you" ? `You lead ${rival.name} by ${gap}` : `${rival.name} leads you by ${gap}`;

  const topBar = (
    <header className="pm-top">
      {onBack ? (
        <button type="button" className="pm-icon-btn pm-back" aria-label="Back" onClick={onBack}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
      ) : (
        <Link href={backHref} className="pm-icon-btn pm-back" aria-label="Back to arena">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </Link>
      )}
      <span className="pm-market">
        <span className={`pm-live-dot${feedLive ? " is-live" : ""}`} aria-hidden="true" />
        <span className="pm-market-sym pm-num">{marketLabel}</span>
        {marketName && <span className="pm-market-name">{marketName}</span>}
        <span className="sr-only">{feedLive ? " live" : " connecting"}</span>
      </span>
      <span className="pm-tags">
        {tags.map((tag, i) => (
          <span key={i} className={`pm-tag pm-num${i === tags.length - 1 ? " is-lit" : ""}`}>{tag}</span>
        ))}
      </span>
      <span className="pm-top-end">
        {round && <span className="pm-round pm-num">Round {round.n} / {round.of}</span>}
        {streak > 0 && (
          <span className="pm-streak" aria-label={`${streak} win streak`}>
            <FlameGlyph /> <span className="pm-num" aria-hidden="true">{streak}</span>
          </span>
        )}
        <button type="button" className="pm-icon-btn" aria-label={sound.muted ? "Turn sound on" : "Turn sound off"} aria-pressed={!sound.muted} onClick={sound.toggle}>
          <SoundIcon muted={sound.muted} />
        </button>
      </span>
    </header>
  );

  if (result) {
    // The settled screen keeps its own (unchanged) layout.
    return (
      <main className="pm-screen is-result" data-market={market}>
        <PulseMovementAlert total={alertTotal} />
        {topBar}
        <ResultView
          result={result}
          stats={finalStats}
          streak={streak}
          rivalName={rival.name}
          rivalKind={rival.kind}
          rivalInitial={rival.initial}
          backHref={backHref}
        />
        <p className="sr-only" aria-live="polite">{announcement}</p>
      </main>
    );
  }

  const rivalSideWord = rival.side ? sideWord(rival.side) : null;
  const rivalStatusGlass = rival.line?.text
    ? <q className="lg-quote">{rival.line.text}</q>
    : rivalSideWord ? `${rivalSideWord} position` : rival.kind === "sibyl" ? "waiting for a clearer move" : "side hidden until the bell";
  const youStatusGlass = position
    ? position.liquidated
      ? "liquidated"
      : <><span className={`is-${position.side}`}>{sideWord(position.side)}</span> {position.leverage}× from <span className="lg-mono">{priceText(position.entryPrice)}</span></>
    : "no position";

  return (
    // From the Arena lobby's "match found" this whole screen is what the lobby chart zooms out into (app/lib/arenaLaunch.ts).
    <ViewTransition name={ARENA_LAUNCH_NAME} share={ARENA_LAUNCH_SHARE} default="none">
      <main ref={screenRef} className={`lg-screen${clockTone === "urgent" ? " is-final" : ""}`} data-market={market}>
        <RankSky calm={roundLive} />
        <section className="lg-chart-layer" aria-label={`${marketLabel} live chart`}>
          <PulseMatchChart
            points={chart.points}
            now={chart.now}
            frozen={chart.frozen}
            marketLabel={marketLabel}
            price={chart.price}
            entry={position ? { t: position.openedAt, p: position.entryPrice, side: position.side } : null}
            positionPnl={position?.pnl ?? 0}
            liq={position ? { price: liquidationPrice(position.side, position.entryPrice, position.leverage), near: nearLiq } : null}
            markers={chart.markers}
            pnlThreshold={0.1}
            band={band}
          />
        </section>

        <PulseMovementAlert total={alertTotal} />
        {(clockTone === "urgent" || nearLiq) && <div className="pm-edge" aria-hidden="true" />}

        <div className="lg-ui">
          <header className="lg-bar">
            {onBack ? (
              <button type="button" className="lg-icon-btn glass lg-press" aria-label="Back" onClick={onBack}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </button>
            ) : (
              <Link href={backHref} className="lg-icon-btn glass lg-press" aria-label="Back to arena">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </Link>
            )}
            <span className="lg-chip glass is-small">
              <span className={`lg-live-dot${feedLive ? " is-live" : ""}`} aria-hidden="true" />
              <span className="lg-chip-sym lg-mono">{marketLabel}</span>
              {marketName && <span className="lg-chip-name">{marketName}</span>}
              <span className="sr-only">{feedLive ? " live" : " connecting"}</span>
            </span>
            {tags.map((tag, i) => (
              <span key={i} className={`lg-chip glass is-small is-tag lg-mono${i === tags.length - 1 ? " is-lit" : ""}`}>{tag}</span>
            ))}
            <span className="lg-bar-end">
              {round && <span className="lg-chip glass is-small lg-mono">Round {round.n} / {round.of}</span>}
              {streak > 0 && (
                <span className="lg-chip glass is-small is-streak" aria-label={`${streak} win streak`}>
                  <FlameGlyph /> <span className="lg-mono" aria-hidden="true">{streak}</span>
                </span>
              )}
              <button type="button" className="lg-icon-btn glass lg-press" aria-label={sound.muted ? "Turn sound on" : "Turn sound off"} aria-pressed={!sound.muted} onClick={sound.toggle}>
                <SoundIcon muted={sound.muted} />
              </button>
            </span>
          </header>

          <section className={`lg-duel is-${display}`} aria-label="Scoreboard">
            <div className="lg-player glass">
              <GlassAvatar who="you" tone={youTone} rank={you.rank} />
              <div className="lg-player-text">
                <p className="lg-player-label">You · {youStatusGlass}</p>
                <GlassBalance text={youBal} value={Math.max(0, you.equity)} />
              </div>
            </div>
            <LensTimer seconds={timer.seconds} total={timer.total ?? 60} caption={timer.caption} tone={clockTone} />
            <div className="lg-player glass is-rival">
              <div className="lg-player-text">
                <p key={rival.line?.key} className="lg-player-label">
                  {rival.name}{rival.line?.text && rivalSideWord ? ` · ${rivalSideWord}` : rival.kind === "sibyl" && !rivalSideWord ? " · AI" : ""} · {rivalStatusGlass}
                </p>
                <GlassBalance text={rivalBal} value={Math.max(0, rival.equity)} />
              </div>
              <GlassAvatar who={rival.kind === "sibyl" ? "sibyl" : "player"} initial={rival.initial} tone={rivalTone} rank={rival.rank} />
            </div>
          </section>

          {bubble && (
            <div className="lg-bubble-row">
              <p key={bubble.key} className="lg-bubble">{bubble.text}</p>
            </div>
          )}

          <div className={`lg-edge${shaking ? " is-shaking" : ""}`}>
            <span className="lg-edge-pct is-you lg-mono" aria-hidden="true">{youPct}%</span>
            <div className="lg-edge-tube glass is-small" style={{ "--lg-share": `${share}%` } as CSSProperties}>
              <span className="lg-edge-you" aria-hidden="true" />
              <span className="lg-edge-rival" aria-hidden="true" />
              <span className="sr-only">{pillSpoken}</span>
            </div>
            <span className="lg-edge-pct is-rival lg-mono" aria-hidden="true">{100 - youPct}%</span>
          </div>

          <PriceReadout points={chart.points} now={chart.now} frozen={chart.frozen} price={chart.price} marketLabel={marketLabel} feedLive={feedLive} />

          <div ref={spacerRef} className="lg-spacer" aria-hidden="true" />

          <Controls controls={controls} position={position} price={chart.price} />
        </div>

        <p className="sr-only" aria-live="polite">{announcement}</p>
      </main>
    </ViewTransition>
  );
}

function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5L6 9H3v6h3l5 4V5z" />
      {muted ? <path d="M16 9l5 6M21 9l-5 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />}
    </svg>
  );
}

/** Purple 3D Rematch for a page that handles the click itself. */
export function RematchAction({ onClick, label = "Rematch" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="pm-rematch" onClick={onClick}>
      <RematchIcon />
      {label}
    </button>
  );
}

export function RematchIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16M3 21v-5h5" />
    </svg>
  );
}

/** For links/buttons from elsewhere (Rematch.tsx's RematchButton) that should look like RematchAction. */
export const PM_REMATCH_CLASS = "pm-rematch";
