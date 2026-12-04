import { betaModeEnabled } from "@/app/lib/betaMode";
import { signedPct } from "@/app/lib/calls";
import type { BestTrade, ProfileRecords } from "@/app/lib/profileTraits";
import type { MatchRecord } from "@/lib/match";

// The profile's KPI strip: one glass card split into cells (win rate, biggest
// ROI, net Embers, Arena duels won, average leverage, best 24h session — not
// in beta mode, which hides the Portfolio), from the account's
// records (lib/activity.ts). `record` (lifetime W/L/T + net Embers,
// matchRecordFor) is only passed on your own profile, so Net Embers and the
// W · L · T split show there alone; others' win rate reads "of N rounds".
// ≤639px Biggest ROI takes a full-width top row over a 2×2 grid.

const count = new Intl.NumberFormat("en-US");
const signedCount = (n: number) => (n > 0 ? `+${count.format(n)}` : n < 0 ? `−${count.format(Math.abs(n))}` : "±0");
const tone = (n: number | null | undefined) => (n == null || n === 0 ? "" : n > 0 ? " is-up" : " is-down");

const tradeTerms = (trade: BestTrade) =>
  trade.kind === "pulse" ? "Pulse round" : trade.kind === "spot" ? "Spot" : `${trade.side === "LONG" ? "↑" : "↓"} ${trade.leverage}×`;

export function ProfileKpis({ records, record }: { records: ProfileRecords | null; record?: MatchRecord }) {
  const bestTrade = records?.bestTrade ?? null;
  const winRate = record ? (record.played ? record.won / record.played : null) : (records?.winRate ?? null);
  const bestSession = records?.bestSession ?? null;
  const avgLeverage = records?.avgLeverage ?? null;
  const positions = records?.positions ?? 0;

  return (
    <section className="profile-card profile-kpis" aria-label="Records">
      <div className="profile-kpi">
        <span className="profile-kpi-label">Win rate</span>
        <strong className="profile-kpi-value">{winRate === null ? "—" : `${(winRate * 100).toFixed(1)}%`}</strong>
        <span className="profile-kpi-sub">
          {record ? (
            <>
              <span className="is-up">{record.won}W</span> · <span className="is-down">{record.lost}L</span> · {record.tied}T
            </>
          ) : records ? (
            `of ${count.format(records.calls)} ${records.unit === "rounds" ? "rounds" : "calls"}`
          ) : (
            "No rounds yet"
          )}
        </span>
      </div>
      <div className="profile-kpi is-highlight">
        <span className="profile-kpi-label">Biggest ROI</span>
        <strong className={`profile-kpi-value${tone(bestTrade?.roi)}`}>{bestTrade ? signedPct(bestTrade.roi) : "—"}</strong>
        <span className="profile-kpi-sub">{bestTrade ? `${bestTrade.market.toUpperCase()} ${tradeTerms(bestTrade)} · ${bestTrade.date}` : "No closed trades yet"}</span>
      </div>
      {record && (
        <div className="profile-kpi">
          <span className="profile-kpi-label">Net Embers</span>
          <strong className="profile-kpi-value is-ember">{signedCount(record.net)}</strong>
          <span className="profile-kpi-sub">
            {count.format(record.played)} {record.played === 1 ? "match" : "matches"}
          </span>
        </div>
      )}
      <div className="profile-kpi">
        <span className="profile-kpi-label">Arena duels won</span>
        <strong className="profile-kpi-value">{records ? count.format(records.duelsWon) : "—"}</strong>
        <span className="profile-kpi-sub">Best streak {records?.longestStreak ?? 0}</span>
      </div>
      {/* Every position ever opened (lib/activity.ts); Pulse fills are only tallied since db/pulse-trade-stats.sql. */}
      <div className="profile-kpi">
        <span className="profile-kpi-label">Avg leverage</span>
        <strong className="profile-kpi-value">{avgLeverage === null ? "—" : `${count.format(Math.round(avgLeverage))}×`}</strong>
        <span className="profile-kpi-sub">{positions ? `across ${count.format(positions)} ${positions === 1 ? "position" : "positions"}` : "No positions recorded yet"}</span>
      </div>
      {!betaModeEnabled() && (
        <div className="profile-kpi">
          <span className="profile-kpi-label">Best 24h session</span>
          <strong className={`profile-kpi-value${tone(bestSession)}`}>{bestSession === null ? "—" : signedPct(bestSession)}</strong>
          <span className="profile-kpi-sub">
            {records?.sessions ? `of ${count.format(records.sessions)} settled ${records.sessions === 1 ? "session" : "sessions"}` : "No sessions yet"}
          </span>
        </div>
      )}
    </section>
  );
}
