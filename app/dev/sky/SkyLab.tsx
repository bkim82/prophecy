"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { RANK_TIERS, type RankTier } from "@/app/lib/rank";
import { RankBackground } from "@/app/RankBackground";
import { useSkyPlacement } from "@/app/RankBackgroundHost";
import "./sky-lab.css";

// Mock lobby + live round over the real rank sky. Everything is fake except
// the canvas, which uses the same component and placement as production.
// URL state: ?rank=oracle&view=live&calm=auto|on|off&ui=0 (hide the controls).

type View = "lobby" | "live";
type CalmMode = "auto" | "on" | "off";
const ROUND_SECONDS = 60;

const isTier = (v: string | null): v is RankTier => RANK_TIERS.includes(v as RankTier);

/** Seeded random walk for the mock chart, so every load looks the same. */
function walk(n: number, seed: number) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out: number[] = [];
  let v = 0;
  for (let i = 0; i < n; i++) {
    v += (rnd() - 0.48) * 2.2;
    out.push(v);
  }
  return out;
}

function MockChart() {
  const pts = useMemo(() => walk(120, 7), []);
  const min = Math.min(...pts), max = Math.max(...pts);
  // Line lives in the left 60%; the right 40% is the NEXT 60s prediction zone.
  const d = pts
    .map((v, i) => `${i ? "L" : "M"}${(i / (pts.length - 1)) * 60},${80 - ((v - min) / (max - min)) * 60}`)
    .join(" ");
  return (
    <svg className="lab-chart" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {[20, 35, 50, 65, 80].map((y) => (
        <line key={y} x1="0" x2="100" y1={y} y2={y} stroke="rgba(255,255,255,0.10)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      <rect x="60" y="10" width="40" height="80" fill="rgba(255,255,255,0.03)" />
      <line x1="60" x2="60" y1="10" y2="90" stroke="rgba(255,255,255,0.25)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      <path d={`${d} L60,90 L0,90 Z`} fill="url(#labFill)" />
      <path d={d} fill="none" stroke="#D4F55A" strokeWidth="2.5" vectorEffect="non-scaling-stroke" className="lab-line" />
      <defs>
        <linearGradient id="labFill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#D4F55A" stopOpacity="0.18" />
          <stop offset="1" stopColor="#D4F55A" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function LiveMock({ seconds, running }: { seconds: number; running: boolean }) {
  return (
    <div className="lab-live">
      <MockChart />
      <span className="lab-zone-label">NEXT 60s</span>
      <div className="lab-live-ui">
        <div className="lab-topbar">
          <span className="lab-pill lab-glass">‹</span>
          <span className="lab-pill lab-glass">● BTC</span>
          <span className="lab-pill lab-glass is-lit">PULSE · 60S</span>
        </div>
        <div className="lab-duel">
          <div className="lab-bar lab-glass">
            <span className="lab-avatar is-you">Y</span>
            <div><b>You</b><small>Long 50× from $104,212</small></div>
            <span className="lab-num is-up">$1,084.20</span>
          </div>
          <div className="lab-timer lab-glass">
            <span className="lab-num">{running ? seconds : ROUND_SECONDS}</span>
            <small>{running ? "seconds left" : "to start"}</small>
          </div>
          <div className="lab-bar lab-glass">
            <span className="lab-avatar is-sibyl">S</span>
            <div><b>Sibyl</b><small>“The tide turns.”</small></div>
            <span className="lab-num is-down">$962.10</span>
          </div>
        </div>
        <div className="lab-edge"><span /></div>
        <div className="lab-price">
          <small>BTC · Bitcoin</small>
          <strong className="lab-num">$104,318.<span>42</span></strong>
          <span className="lab-num is-up">+0.10%</span>
        </div>
        <div className="lab-spacer" />
        <div className="lab-controls">
          <button type="button" className="lab-trade is-long">Long</button>
          <button type="button" className="lab-trade is-short">Short</button>
        </div>
      </div>
    </div>
  );
}

function LobbyMock() {
  return (
    <div className="lab-lobby">
      <div className="lab-card lab-glass lab-lobby-chart">
        <div className="lab-price">
          <small>NVDA · Live · Volatility: Average</small>
          <strong className="lab-num">$182.<span>44</span></strong>
        </div>
        <MockChart />
      </div>
      <div className="lab-card lab-glass lab-call">
        <b className="lab-wordmark">PULSE</b>
        <p>60-second rounds. Call it, hold it, close it.</p>
        <div className="lab-seg"><span className="is-on">60s</span><span>3 × 60s</span></div>
        <div className="lab-seg"><span>$5</span><span className="is-on">$10</span><span>$25</span></div>
        <button type="button" className="lab-play">Play</button>
      </div>
    </div>
  );
}

export default function SkyLab() {
  const router = useRouter();
  const params = useSearchParams();
  const placement = useSkyPlacement();

  const rank: RankTier = isTier(params.get("rank")) ? (params.get("rank") as RankTier) : "oracle";
  const view: View = params.get("view") === "live" ? "live" : "lobby";
  const calmParam = params.get("calm");
  const calmMode: CalmMode = calmParam === "on" || calmParam === "off" ? calmParam : "auto";
  const showUi = params.get("ui") !== "0";

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    router.replace(`?${next.toString()}`, { scroll: false });
  };

  // Simulated live round: calm while the clock runs (auto mode), then back out.
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endsAt === null) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= endsAt) setEndsAt(null);
    }, 250);
    return () => window.clearInterval(id);
  }, [endsAt]);
  const running = endsAt !== null && now < endsAt;
  const seconds = endsAt === null ? ROUND_SECONDS : Math.max(0, Math.ceil((endsAt - now) / 1000));

  const calm = calmMode === "on" ? true : calmMode === "off" ? false : view === "live" && running;

  // "H" toggles the control panel for clean screenshots.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "h" && !(e.target instanceof HTMLInputElement)) set({ ui: showUi ? "0" : null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const rankUp = () => {
    const i = RANK_TIERS.indexOf(rank);
    set({ rank: RANK_TIERS[(i + 1) % RANK_TIERS.length] });
  };

  return (
    <main className="sky-lab">
      <RankBackground rank={rank} calm={calm} {...placement} />

      {view === "live" ? <LiveMock seconds={seconds} running={running} /> : <LobbyMock />}

      {showUi && (
        <aside className="lab-panel" aria-label="Sky lab controls">
          <div className="lab-row">
            <span className="lab-label">Rank</span>
            <div className="lab-pills">
              {RANK_TIERS.map((t) => (
                <button key={t} type="button" aria-pressed={t === rank} onClick={() => set({ rank: t })}>{t}</button>
              ))}
            </div>
          </div>
          <div className="lab-row">
            <span className="lab-label">View</span>
            <div className="lab-pills">
              {(["lobby", "live"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={v === view} onClick={() => set({ view: v })}>{v}</button>
              ))}
            </div>
          </div>
          <div className="lab-row">
            <span className="lab-label">Calm</span>
            <div className="lab-pills">
              {(["auto", "on", "off"] as const).map((c) => (
                <button key={c} type="button" aria-pressed={c === calmMode} onClick={() => set({ calm: c === "auto" ? null : c })}>{c}</button>
              ))}
            </div>
          </div>
          <div className="lab-row">
            <button
              type="button"
              className="lab-action"
              onClick={() => {
                if (running) setEndsAt(null);
                else {
                  set({ view: "live", calm: null });
                  setNow(Date.now());
                  setEndsAt(Date.now() + ROUND_SECONDS * 1000);
                }
              }}
            >
              {running ? `End round (${seconds}s)` : "Start 60s round"}
            </button>
            <button type="button" className="lab-action" onClick={rankUp}>Rank up →</button>
          </div>
          <p className="lab-hint">
            calm is <b>{calm ? "on" : "off"}</b> · auto = calm while a live round runs · press <kbd>H</kbd> to hide this panel ·
            use devtools device mode for 1440×900 / 1920×1080 / 1280×720 / 390px
          </p>
        </aside>
      )}
    </main>
  );
}
