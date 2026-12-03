"use client";

import { type PointerEvent as ReactPointerEvent, useEffect, useId, useLayoutEffect, useRef, useState, useMemo } from "react";
import { ChartBeam, lineKnots } from "./duel/ArenaChart";
import { WINDOW_MS } from "./feedConfig";
import { monotonePath, monotoneYAt, useFrameClock, useReducedMotion, windowSlice } from "./MarketChart";
import type { PricePoint } from "./usePriceFeed";

/**
 * The in-match Pulse chart (app/PulseMatch.tsx), drawn full-bleed as the
 * screen's background (the "content layer" under the glass controls). Real
 * pixels: the viewBox follows the box, which covers the whole match screen.
 * History fills the left HISTORY_FRAC of the width; right of "now" is the
 * faint NEXT 60s zone holding the Arena chart's sweeping long/short beam. The price
 * range is fitted into `band` (the gap between the price readout and the
 * controls, measured by MatchScreen) while the grid and the area fill keep
 * going to the bottom of the screen behind the controls. In a position: a
 * dashed entry line with a side pill, the gap between price and entry shaded
 * green (profit) or red (loss), the post-entry line coloured by P&L, floating
 * +$/−$ labels off the head on big ticks, and the liquidation line once price
 * nears it. Hovering (mouse) or touching (finger) uncovered parts of the plot
 * shows a crosshair with the price and time at that point. Styles: `.lg-*` in
 * app/pulse-glass.css.
 */

export type MatchChartMarker = {
  t: number;
  p: number;
  side: "long" | "short";
  action: "entry" | "exit" | "reverse";
  /** "rival" draws dashed. */
  owner: "you" | "rival";
  /** Time is only approximate (e.g. a liquidation noticed on a later poll): kept off the line. */
  approxTime?: boolean;
};

type Props = {
  points: PricePoint[];
  /** Wall clock driving the right edge, so the window scrolls on its own. */
  now: number;
  frozen: boolean;
  marketLabel: string;
  /** Headline price (last trade). */
  price: number | null;
  entry: { t: number; p: number; side: "long" | "short" } | null;
  /** Live P&L of the open position; colours the post-entry line and fill. */
  positionPnl: number;
  /** Shown only while `near`: price is within reach of the liquidation price. */
  liq: { price: number; near: boolean } | null;
  markers: MatchChartMarker[];
  /** A tick moving P&L by at least this much floats a label off the head. */
  pnlThreshold: number;
  /** Vertical px span (within this box) the price range is fitted into; null = a default band. */
  band: { top: number; bottom: number } | null;
};

// "Now" sits at this share of the width; the rest is the NEXT zone.
const HISTORY_FRAC = 0.58;
// The area fill fades in over this share of the history width.
const FADE_FRAC = 0.12;
const NEXT_LABEL = `NEXT ${Math.round(WINDOW_MS / 1000)}s`;
// Room at the right edge for the glass price chip.
const CHIP_W = 96;
// Easing, as the Arena lobby chart (app/duel/ArenaChart.tsx): the head glides
// to each new price and the y-range eases to its new fit instead of snapping.
const HEAD_TAU_MS = 140;
const RANGE_TAU_MS = 320;
// The feed stamps its live edge on a 100ms clock; a last point this close to
// `now` is that edge and is re-pinned to the frame clock so it scrolls smoothly.
const EDGE_SLACK_MS = 250;
// The beam ahead of the head (ChartBeam, app/duel/ArenaChart.tsx): this share of the
// space between the head and the price chip, capped in px.
const BEAM_LEN_FRAC = 0.6;
const BEAM_MAX_LEN = 180;

const C = {
  // The market's line colour (--lg-line per [data-market], app/pulse-glass.css); NVDA/default lime.
  lime: "var(--lg-line)",
  violet: "#9B85FF",
  lineMid: "var(--lg-line)",
  lineEnd: "var(--lg-line-end)",
  green: "#B5F0A4",
  greenBright: "#C6F5B8",
  red: "#FF9A9A",
  redBright: "#FFB3B3",
  grid: "rgba(255,255,255,0.10)",
  zone: "rgba(255,255,255,0.025)",
  divider: "rgba(255,255,255,0.15)",
  bg: "#12101C",
  text: "#F4F2FF",
  ink: "#0A0910",
  greenPill: "rgba(140,235,150,0.18)",
  redPill: "rgba(255,110,120,0.18)",
  liqPill: "rgba(255,110,120,0.24)",
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const priceText = (n: number, decimals = 2) =>
  n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

function valueAt(points: PricePoint[], t: number): number {
  if (t <= points[0].t) return points[0].p;
  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    if (b.t >= t) {
      const a = points[i - 1];
      const f = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
      return a.p + (b.p - a.p) * f;
    }
  }
  return points[points.length - 1].p;
}

/**
 * Insert fills into the line's knots, so a fill's dot and the entry line start
 * on the curve. The line plots the feed's bid/ask midpoint while fills price
 * at the server's last trade a beat later — without this the dot floats off
 * the line. Fills outside the drawn span (scrolled off, or past the head) are
 * skipped; lineKnots would merge a fill into a neighbouring sample, so this
 * runs after it.
 */
function spliceFills(knots: PricePoint[], fills: PricePoint[]): PricePoint[] {
  if (fills.length === 0 || knots.length < 2) return knots;
  const t0 = knots[0].t;
  const tHead = knots[knots.length - 1].t;
  const inside = fills
    .filter((fill) => fill.t > t0 && fill.t < tHead)
    .sort((a, b) => a.t - b.t)
    .filter((fill, i, list) => i === 0 || fill.t - list[i - 1].t >= 1);
  if (inside.length === 0) return knots;
  const out: PricePoint[] = [];
  let j = 0;
  for (const knot of knots) {
    // A fill on a knot's exact time replaces it (never the head: fills stop short of it).
    while (j < inside.length && inside[j].t <= knot.t) out.push(inside[j++]);
    if (out.at(-1)?.t !== knot.t) out.push(knot);
  }
  return out;
}

type Pop = { id: number; text: string; up: boolean; x: number; y: number };

export default function PulseMatchChart({
  points, now, frozen, marketLabel, price, entry, positionPnl, liq, markers, pnlThreshold, band,
}: Props) {
  const uid = useId().replace(/:/g, "");
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [pops, setPops] = useState<Pop[]>([]);
  // Crosshair: the pointer's x in chart px while hovering/touching, else null.
  const [hoverX, setHoverX] = useState<number | null>(null);
  const headRef = useRef({ x: 0, y: 0 });
  const prevPnlRef = useRef<number | null>(null);
  const popIdRef = useRef(0);
  const reduced = useReducedMotion();
  // Per-frame clock while live, so the window scrolls continuously rather than
  // in the feed's 100ms steps. Local to the chart: the rest of the screen
  // doesn't re-render per frame.
  const clock = useFrameClock(now, !reduced && !frozen);
  const anim = useRef<{ at: number; head: number; low: number; high: number } | null>(null);

  // Measured before the first paint, not on the observer's first callback: the
  // screen's opening frame (the Arena lobby zooms out into it) draws the line
  // rather than "Waiting for price data…".
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const apply = (width: number, height: number) => {
      const w = Math.round(width);
      const h = Math.round(height);
      setSize((prev) => (prev && prev.w === w && prev.h === h ? prev : w > 0 && h > 0 ? { w, h } : null));
    };
    apply(el.clientWidth, el.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([item]) => apply(item.contentRect.width, item.contentRect.height));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A new position starts its own P&L baseline — entering isn't a "tick".
  const entryKey = entry ? `${entry.t}-${entry.side}` : null;
  useEffect(() => {
    prevPnlRef.current = null;
  }, [entryKey]);

  useEffect(() => {
    if (!entry || frozen) return;
    const prev = prevPnlRef.current;
    prevPnlRef.current = positionPnl;
    if (prev === null) return;
    const delta = positionPnl - prev;
    if (Math.abs(delta) < pnlThreshold) return;
    const id = ++popIdRef.current;
    const text = `${delta >= 0 ? "+" : "−"}$${Math.abs(delta).toFixed(2)}`;
    setPops((list) => [...list.slice(-2), { id, text, up: delta >= 0, x: headRef.current.x, y: headRef.current.y }]);
    window.setTimeout(() => setPops((list) => list.filter((pop) => pop.id !== id)), 1400);
    // Fires per P&L change only; entry/frozen gate it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionPnl]);

  const pinned = useMemo(() => {
    const last = points.at(-1);
    if (frozen || !last || last.t < now - EDGE_SLACK_MS || clock <= last.t) return points;
    return [...points.slice(0, -1), { t: clock, p: last.p }];
  }, [points, now, clock, frozen]);
  const t1 = frozen ? pinned[pinned.length - 1]?.t ?? now : Math.max(clock, pinned[pinned.length - 1]?.t ?? clock);
  const t0 = t1 - WINDOW_MS;
  const visible = windowSlice(pinned, t0);
  const ready = visible.length >= 2 && size !== null;

  // The price range fits this band; everything else runs edge to edge.
  const h0 = size?.h ?? 0;
  const bandTop = band ? clamp(band.top, 0, h0) : h0 * 0.38;
  const bandBottom = band ? clamp(band.bottom, bandTop + 80, Math.max(bandTop + 80, h0)) : h0 * 0.7;

  if (!ready) {
    return (
      <div ref={boxRef} className="lg-chart">
        <p className="lg-chart-wait" style={{ top: (bandTop + bandBottom) / 2 }}>Waiting for price data…</p>
      </div>
    );
  }

  const { w, h } = size;
  const padTop = bandTop;
  const baseline = bandBottom;
  const innerH = Math.max(40, baseline - padTop);

  // Your fills (and the open entry), drawn on the line — see spliceFills.
  const fills: PricePoint[] = markers.filter((marker) => marker.owner === "you" && !marker.approxTime).map(({ t, p }) => ({ t, p }));
  if (entry) fills.push({ t: entry.t, p: entry.p });
  const values = visible.map((point) => point.p);
  for (const fill of fills) if (fill.t > t0 && fill.t < t1) values.push(fill.p);
  if (entry) values.push(entry.p);
  const showLiq = liq !== null && liq.near;
  if (showLiq) values.push(liq.price);
  const rawLow = Math.min(...values);
  const rawHigh = Math.max(...values);
  const span = Math.max(rawHigh - rawLow, rawHigh * 0.00015);
  const targetLow = rawLow - span * 0.12;
  const targetHigh = rawHigh + span * 0.12;
  const targetHead = visible[visible.length - 1].p;
  // Exponential ease toward the targets; idempotent for a repeat render (dt = 0).
  // Frozen (settled) snaps: its t1 stops advancing, so an ease would never land.
  let low = targetLow;
  let high = targetHigh;
  let head = targetHead;
  const prevAnim = anim.current;
  if (prevAnim && !reduced && !frozen) {
    const dt = Math.max(0, t1 - prevAnim.at);
    const kHead = 1 - Math.exp(-dt / HEAD_TAU_MS);
    const kRange = 1 - Math.exp(-dt / RANGE_TAU_MS);
    head = prevAnim.head + (targetHead - prevAnim.head) * kHead;
    // Keep everything drawn in view — every price but the head's target, which
    // the eased head stands in for, so a jump doesn't snap the range open
    // ahead of the head and make an up-move dip first.
    const drawn = values.slice(0, visible.length - 1).concat(values.slice(visible.length), head);
    low = Math.min(prevAnim.low + (targetLow - prevAnim.low) * kRange, ...drawn);
    high = Math.max(prevAnim.high + (targetHigh - prevAnim.high) * kRange, ...drawn);
  }
  anim.current = { at: t1, head, low, high };
  const decimals = high - low < 25 ? 2 : 0;

  const dataRight = w * HISTORY_FRAC;
  const x = (t: number) => ((t - t0) / WINDOW_MS) * dataRight;
  const y = (p: number) => padTop + ((high - p) / (high - low)) * innerH;

  // Drop the feed's carried-forward flat runs so the curve moves between real
  // price changes instead of drawing a staircase; the last knot rides the eased head.
  const knots = spliceFills(lineKnots(visible), fills);
  const xs = knots.map((point) => x(point.t));
  const ys = knots.map((point, i) => y(i === knots.length - 1 ? head : point.p));
  const lineD = monotonePath(xs, ys);
  const headX = xs[xs.length - 1];
  const headY = ys[ys.length - 1];
  headRef.current = { x: headX, y: headY };

  const inProfit = positionPnl >= 0;
  const pnlStroke = inProfit ? C.greenBright : C.redBright;
  const headColor = entry ? pnlStroke : C.lime;

  // Post-entry stretch of the line, for the profit/loss fill.
  let shadeD: string | null = null;
  let entryX = 0;
  let entryY = 0;
  if (entry) {
    entryY = y(entry.p);
    const startT = Math.max(entry.t, visible[0].t);
    entryX = x(startT);
    const sub = knots.filter((point) => point.t > startT);
    const subXs = [entryX, ...sub.map((point) => x(point.t))];
    const subYs = [y(valueAt(knots, startT)), ...sub.map((point, i) => y(i === sub.length - 1 ? head : point.p))];
    if (subXs.length >= 2) {
      shadeD = `${monotonePath(subXs, subYs)}L${headX.toFixed(2)},${entryY.toFixed(2)}L${entryX.toFixed(2)},${entryY.toFixed(2)}Z`;
    }
  }
  const entryFrac = entry ? clamp((entryX - xs[0]) / Math.max(1, headX - xs[0]), 0, 1) : 1;
  // Long profits above the entry line, short below.
  const profitAbove = entry?.side !== "short";

  // Gridlines every quarter of the band, continued above and below it to the screen edges.
  const gridStep = innerH / 4;
  const gridLines: { y: number; value: number; labelled: boolean }[] = [];
  for (let k = -Math.ceil(padTop / gridStep); padTop + (k + 0.5) * gridStep <= h; k++) {
    const gy = padTop + (k + 0.5) * gridStep;
    if (gy < 0) continue;
    gridLines.push({ y: gy, value: high - ((high - low) * (k + 0.5)) / 4, labelled: k >= 0 && k < 4 });
  }

  // Beam: reaches toward the price chip, capped at BEAM_MAX_LEN; its ±30° sweep spans ±beamReach vertically.
  const fanX = Math.max(headX + 40, w - CHIP_W - 28);
  const beamLen = Math.min(BEAM_MAX_LEN, Math.max(0, (fanX - headX) * BEAM_LEN_FRAC));
  const beamReach = beamLen * 0.5;
  // Phones: the band's edges touch the readout (H/L) and controls, so cone labels only show when they fit inside it.
  const narrow = w <= 680;
  const showZone = !frozen;

  const entryLabel = entry ? `${entry.side === "long" ? "LONG" : "SHORT"} @ ${priceText(entry.p, decimals)}` : "";
  const entryColor = entry?.side === "short" ? C.red : C.green;
  const pillW = 32 + entryLabel.length * 6.6;
  // Pill sits under the line unless that would run past the band.
  const pillY = entryY + 30 > baseline ? entryY - 28 : entryY + 6;

  const liqY = showLiq ? y(liq.price) : 0;
  const liqText = showLiq ? `LIQ ${priceText(liq.price, decimals)}` : "";

  const headPrice = priceText(visible[visible.length - 1].p, decimals);
  const chipY = clamp(headY, 14, h - 14);

  // Crosshair, clamped to the drawn line (its first knot to the head). The dot
  // takes the curve's own y (monotoneYAt, the same spline as lineD) and the
  // price is read back off that y, so dot, line and label always agree.
  let cross: { x: number; y: number; price: string; ago: string } | null = null;
  if (hoverX !== null && xs.length >= 2) {
    const cx = clamp(hoverX, xs[0], headX);
    const cy = monotoneYAt(xs, ys, cx);
    const ct = t0 + (cx / dataRight) * WINDOW_MS;
    const cp = high - ((cy - padTop) / innerH) * (high - low);
    const agoS = Math.max(0, (t1 - ct) / 1000);
    cross = { x: cx, y: cy, price: priceText(cp, decimals), ago: agoS < 0.05 ? "now" : `−${agoS.toFixed(1)}s` };
  }
  const pointerX = (event: ReactPointerEvent<SVGSVGElement>) => event.clientX - event.currentTarget.getBoundingClientRect().left;

  const label = [
    `${marketLabel} price over the last minute${price !== null ? `, now ${priceText(price)}` : ""}`,
    entry ? `; your ${entry.side} from ${priceText(entry.p)} is ${inProfit ? "in profit" : "losing"}` : "",
    showLiq ? `; liquidation price ${priceText(liq.price)} is close` : "",
  ].join("");

  return (
    <div ref={boxRef} className={`lg-chart${entry ? (inProfit ? " is-up" : " is-down") : ""}`}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="lg-chart-svg"
        onPointerDown={(event) => setHoverX(pointerX(event))}
        onPointerMove={(event) => setHoverX(pointerX(event))}
        onPointerLeave={() => setHoverX(null)}
        onPointerCancel={() => setHoverX(null)}
        onPointerUp={(event) => { if (event.pointerType !== "mouse") setHoverX(null); }}
      >
        <defs>
          <linearGradient id={`${uid}-area`} gradientUnits="userSpaceOnUse" x1="0" y1={padTop} x2="0" y2={h}>
            <stop offset="0" stopColor={C.lime} stopOpacity="0.22" />
            <stop offset="1" stopColor={C.lime} stopOpacity="0.04" />
          </linearGradient>
          <linearGradient id={`${uid}-profit`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={C.green} stopOpacity={profitAbove ? 0.45 : 0.06} />
            <stop offset="1" stopColor={C.green} stopOpacity={profitAbove ? 0.06 : 0.45} />
          </linearGradient>
          <linearGradient id={`${uid}-loss`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={C.red} stopOpacity={profitAbove ? 0.06 : 0.45} />
            <stop offset="1" stopColor={C.red} stopOpacity={profitAbove ? 0.45 : 0.06} />
          </linearGradient>
          <linearGradient id={`${uid}-line`} gradientUnits="userSpaceOnUse" x1={xs[0]} x2={headX} y1="0" y2="0">
            <stop offset="0" stopColor={C.violet} stopOpacity="0.3" />
            {entry ? (
              <>
                <stop offset={Math.max(0.001, entryFrac)} stopColor={C.lineMid} />
                <stop offset={Math.min(1, entryFrac + 0.002)} stopColor={pnlStroke} />
                <stop offset="1" stopColor={pnlStroke} />
              </>
            ) : (
              <>
                <stop offset="0.6" stopColor={C.lineMid} />
                <stop offset="1" stopColor={C.lineEnd} />
              </>
            )}
          </linearGradient>
          {/* Fades the area in from the left edge. */}
          <linearGradient id={`${uid}-fade`} gradientUnits="userSpaceOnUse" x1="0" x2={dataRight * FADE_FRAC} y1="0" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="1" stopColor="#fff" stopOpacity="1" />
          </linearGradient>
          <mask id={`${uid}-fade-mask`} maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
            <rect x="0" y="0" width={w} height={h} fill={`url(#${uid}-fade)`} />
          </mask>
          <clipPath id={`${uid}-above`}><rect x="0" y="0" width={w} height={Math.max(0, entryY)} /></clipPath>
          <clipPath id={`${uid}-below`}><rect x="0" y={entryY} width={w} height={Math.max(0, h - entryY)} /></clipPath>
        </defs>

        {showZone && (
          <g pointerEvents="none">
            <rect x={headX} y="0" width={Math.max(0, w - headX)} height={h} fill={C.zone} />
            <line x1={headX} x2={headX} y1="0" y2={h} stroke={C.divider} strokeDasharray="4 6" />
            <text x={(headX + fanX) / 2} y={Math.max(padTop - 14, 14)} textAnchor="middle" className="lg-chart-zone">{NEXT_LABEL}</text>
          </g>
        )}

        <g pointerEvents="none">
          {gridLines.map((line) => (
            <g key={line.y}>
              <line x1="0" x2={w} y1={line.y} y2={line.y} stroke={C.grid} />
              {line.labelled && Math.abs(line.y - chipY) > 18 && (
                <text x={w - 14} y={line.y - 6} textAnchor="end" className="lg-chart-axis">{priceText(line.value, decimals)}</text>
              )}
            </g>
          ))}
        </g>

        {/* Area under the line, down to the bottom of the screen (behind the controls). */}
        <path d={`${lineD}L${headX},${h}L${xs[0]},${h}Z`} fill={`url(#${uid}-area)`} mask={`url(#${uid}-fade-mask)`} pointerEvents="none" />

        {shadeD && (
          <g pointerEvents="none">
            <path d={shadeD} fill={`url(#${uid}-${profitAbove ? "profit" : "loss"})`} clipPath={`url(#${uid}-above)`} />
            <path d={shadeD} fill={`url(#${uid}-${profitAbove ? "loss" : "profit"})`} clipPath={`url(#${uid}-below)`} />
          </g>
        )}

        {entry && (
          <g pointerEvents="none">
            <line x1="0" x2={w} y1={entryY} y2={entryY} stroke={entryColor} strokeWidth="1.2" strokeDasharray="5 4" opacity="0.85" />
            <g transform={`translate(12, ${pillY})`}>
              <rect width={pillW} height="22" rx="11" fill={entry.side === "short" ? C.redPill : C.greenPill} stroke={entryColor} strokeOpacity="0.6" />
              <circle cx="12" cy="11" r="7" fill={entryColor} />
              <text x="12" y="14.5" textAnchor="middle" className="lg-chart-pill-avatar">Y</text>
              <text x="24" y="15" className="lg-chart-pill-text" fill={entryColor}>{entryLabel}</text>
            </g>
          </g>
        )}

        {showLiq && (
          <g pointerEvents="none" className="lg-chart-liq">
            <line x1="0" x2={w} y1={liqY} y2={liqY} stroke={C.red} strokeWidth="1.5" strokeDasharray="3 3" />
            <g transform={`translate(${Math.max(12, dataRight - 110)}, ${liqY < padTop + 24 ? liqY + 5 : liqY - 25})`}>
              <rect width="100" height="20" rx="10" fill={C.liqPill} stroke={C.red} />
              <text x="50" y="14" textAnchor="middle" className="lg-chart-pill-text" fill={C.redBright}>{liqText}</text>
            </g>
          </g>
        )}

        {/* The live price as a level across the screen. */}
        <line x1="0" x2={w} y1={headY} y2={headY} stroke={entry ? headColor : "color-mix(in srgb, var(--lg-line) 35%, transparent)"} strokeOpacity={entry ? 0.45 : 1} strokeDasharray="4 6" pointerEvents="none" />

        <path d={lineD} fill="none" stroke={`url(#${uid}-line)`} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="lg-chart-line" pointerEvents="none" />

        {/* The unknown: the Arena chart's lighthouse beam, sweeping up (long) and down (short) from the head;
            after the line so its additive blend lights it where it passes. */}
        {!entry && !frozen && (
          <>
            <ChartBeam uid={uid} headX={headX} headY={headY} len={beamLen} clip={{ x: headX, y: 0, w: w - headX, h }} />
            <g className="lg-fan" pointerEvents="none">
              {beamReach > 16 && (!narrow || headY - beamReach - 10 >= padTop + 8) && <text x={headX + beamLen} y={headY - beamReach - 10} textAnchor="end" className="lg-chart-fan" fill={C.green}>LONG ↑</text>}
              {beamReach > 16 && (!narrow || headY + beamReach + 18 <= baseline) && <text x={headX + beamLen} y={headY + beamReach + 18} textAnchor="end" className="lg-chart-fan" fill={C.red}>SHORT ↓</text>}
            </g>
          </>
        )}

        {markers.map((marker, i) => {
          if (marker.t < t0 || marker.t > t1) return null;
          const mx = x(marker.t);
          const my = y(clamp(marker.p, low, high));
          const color = marker.side === "long" ? C.green : C.red;
          const dash = marker.owner === "rival" ? "2 2" : undefined;
          return marker.action === "exit" ? (
            <rect key={i} x={mx - 4} y={my - 4} width="8" height="8" rx="2" fill={C.bg} stroke={color} strokeWidth="2" strokeDasharray={dash} />
          ) : (
            <circle key={i} cx={mx} cy={my} r="4" fill={C.bg} stroke={color} strokeWidth="2" strokeDasharray={dash} />
          );
        })}

        {/* Head: a 10px white core inside a 28px pulsing halo. */}
        <g transform={`translate(${headX} ${headY})`} pointerEvents="none">
          <circle r="14" fill={entry ? headColor : C.lime} fillOpacity="0.25" className={`lg-head-halo${frozen ? "" : " is-live"}`} />
          <circle r="5" fill="#FFFFFF" />
        </g>

        {cross && (
          <g pointerEvents="none" className="lg-cross">
            <line x1={cross.x} x2={cross.x} y1="0" y2={h} stroke={C.text} strokeOpacity="0.4" strokeDasharray="2 3" />
            <line x1="0" x2={w} y1={cross.y} y2={cross.y} stroke={C.text} strokeOpacity="0.4" strokeDasharray="2 3" />
            <circle cx={cross.x} cy={cross.y} r="5" fill={C.bg} stroke={C.text} strokeWidth="2" />
            <g transform={`translate(${clamp(cross.x + 10, 4, w - 84)}, ${clamp(cross.y - 30, 4, h - 26)})`}>
              <rect width="80" height="22" rx="11" fill={C.text} />
              <text x="40" y="15" textAnchor="middle" className="lg-chart-pill-text" fill={C.ink}>{cross.price}</text>
            </g>
            <g transform={`translate(${clamp(cross.x - 30, 4, w - 64)}, ${clamp(cross.y + 10, 4, h - 22)})`}>
              <rect width="60" height="18" rx="9" fill={C.text} fillOpacity="0.85" />
              <text x="30" y="12.5" textAnchor="middle" className="lg-chart-pill-text" fill={C.ink}>{cross.ago}</text>
            </g>
          </g>
        )}
      </svg>

      {/* Glass price chip on the right edge, level with the head. */}
      <span className={`lg-price-chip lg-mono${entry ? (inProfit ? " is-up" : " is-down") : ""}`} style={{ top: chipY }} aria-hidden="true">
        {headPrice}
      </span>

      <div className="lg-pops" aria-hidden="true">
        {pops.map((pop) => (
          <span key={pop.id} className={`lg-pop lg-mono ${pop.up ? "is-up" : "is-down"}`} style={{ left: pop.x + 14, top: pop.y - 16 }}>
            {pop.text}
          </span>
        ))}
      </div>
    </div>
  );
}
