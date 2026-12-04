"use client";

import { useEffect, useMemo, useState } from "react";
import { MarketChart } from "@/app/MarketChart";
import type { PricePoint } from "@/app/usePriceFeed";

// Own profile: round P&L over the last 1H / 1D / 7D / 30D — the running sum
// of your P&L per settled Arena round inside the window, from 0 at its start
// (pnlSeriesFor, lib/match.ts). Drawn by the 24h Portfolio's MarketChart
// (same sweep-in entrance, orb head, scrub tooltip; no long/short fan), with
// rounds at their real times as steps, and the head riding `now`. Polls
// GET /api/profile/pnl so rounds you settle elsewhere land without a reload.

export type PnlPoint = { at: number; pnl: number };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const RANGES = [
  { id: "1h", label: "1H", ms: HOUR, tickMs: 10 * MINUTE, spoken: "hour", dates: false },
  { id: "1d", label: "1D", ms: DAY, tickMs: 4 * HOUR, spoken: "24 hours", dates: false },
  { id: "7d", label: "7D", ms: 7 * DAY, tickMs: DAY, spoken: "7 days", dates: true },
  { id: "30d", label: "30D", ms: 30 * DAY, tickMs: 7 * DAY, spoken: "30 days", dates: true },
] as const;
type Range = (typeof RANGES)[number];
type RangeId = Range["id"];

const POLL_MS = 30_000;
const CLOCK_MS = 5_000;
// Each round's P&L lands as a near-vertical step this share of the window wide.
const STEP_FRAC = 1 / 500;

const usdCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usdCompact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
const signedUsd = (n: number) => `${sign(n)}${usdCents.format(Math.abs(n))}`;
// The chart's price pill is ~62px wide: compact past $1k so it fits.
const chartUsd = (n: number) => `${sign(n)}${(Math.abs(n) >= 1000 ? usdCompact : usdCents).format(Math.abs(n))}`;
const formatTime = (dates: boolean) => (t: number) =>
  new Date(t).toLocaleString("en-US", dates ? { month: "short", day: "numeric" } : { hour12: false, hour: "2-digit", minute: "2-digit" });

/** Running P&L across the window: 0 at its start, a step at each round, held flat to `now`. */
function seriesFor(points: PnlPoint[], range: Range, now: number) {
  const t0 = now - range.ms;
  const step = range.ms * STEP_FRAC;
  const series: PricePoint[] = [{ t: t0, p: 0 }];
  let total = 0;
  let rounds = 0;
  for (const point of points) {
    if (point.at < t0 || point.at > now) continue;
    const last = series[series.length - 1];
    series.push({ t: Math.max(last.t, point.at - step), p: total });
    total += point.pnl;
    rounds += 1;
    series.push({ t: point.at, p: total });
  }
  series.push({ t: now, p: total });
  return { series, total, rounds };
}

// `now` comes from the server; the first range with any rounds opens selected.
export function PnlChart({ points: initialPoints, now: serverNow }: { points: PnlPoint[]; now: number }) {
  const [points, setPoints] = useState(initialPoints);
  const [now, setNow] = useState(serverNow);
  const [range, setRange] = useState<RangeId>(
    () => RANGES.find((option) => initialPoints.some((point) => point.at >= serverNow - option.ms))?.id ?? "1d",
  );

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), CLOCK_MS);
    let cancelled = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/profile/pnl", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { points?: PnlPoint[] };
        if (data.points && !cancelled) setPoints(data.points);
      } catch {
        // Keep the last series.
      }
    };
    const poll = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      clearInterval(tick);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const selected = RANGES.find((option) => option.id === range) ?? RANGES[1];
  const { series, total, rounds } = useMemo(() => seriesFor(points, selected, now), [points, selected, now]);
  const tone = total > 0 ? " is-up" : total < 0 ? " is-down" : "";

  return (
    <section className="profile-card profile-chart-card" aria-label="Round P&L">
      <div className="profile-chart-head">
        <div className="profile-chart-title">
          <h2 className="profile-card-label">Round P&amp;L · {selected.label}</h2>
          <strong className={`profile-chart-total${tone}`}>{signedUsd(total)}</strong>
          <span className="profile-chart-sub muted">
            {rounds === 0 ? `No rounds in the last ${selected.spoken}` : `${rounds} ${rounds === 1 ? "round" : "rounds"} in the last ${selected.spoken}`}
          </span>
        </div>
        <div className="feed-tabs profile-range" role="group" aria-label="Chart range">
          {RANGES.map((option) => (
            <button
              key={option.id}
              type="button"
              className={range === option.id ? "active" : ""}
              aria-pressed={range === option.id}
              onClick={() => setRange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div className={`profile-chart${tone}`}>
        <MarketChart
          points={series}
          now={now}
          label={`Round P&L ${selected.label}`}
          tickSize={0.01}
          height="fill"
          windowMs={selected.ms}
          tickMs={selected.tickMs}
          windowLabel={selected.spoken}
          formatPrice={chartUsd}
          formatTime={formatTime(selected.dates)}
          smooth={false}
          future={false}
        />
      </div>
    </section>
  );
}
