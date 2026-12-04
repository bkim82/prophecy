// How someone trades, for the profile header, Accuracy by asset and Pinned
// highlight (app/profile/[handle]/ProfileView.tsx, PinnedHighlight.tsx):
// per-asset call accuracy, the signature asset derived from it, a trading
// archetype, and the pinned highlights, plus the all-time records behind the
// KPI strip (ProfileKpis.tsx).
// Client-safe. Every number comes from what the account played: settled
// Arena matches and 24h Portfolio activity (lib/activity.ts, lib/match.ts).
import type { Market, Side } from "@/app/lib/posts";

// `accuracy` = share of settled calls on that asset that came true.
export type AssetAccuracy = { asset: string; accuracy: number; calls: number };

export const ASSET_META: Record<string, { symbol: string; symbolClass: string }> = {
  BTC: { symbol: "₿", symbolClass: "btc-symbol" },
  ETH: { symbol: "Ξ", symbolClass: "eth-symbol" },
  DOGE: { symbol: "Ð", symbolClass: "doge-symbol" },
  SOL: { symbol: "◎", symbolClass: "sol-symbol" },
};

// The asset they call most; a tie goes to the more accurate one.
export function signatureAsset(rows: AssetAccuracy[]): AssetAccuracy | null {
  return rows.reduce<AssetAccuracy | null>(
    (best, row) => (!best || row.calls > best.calls || (row.calls === best.calls && row.accuracy > best.accuracy) ? row : best),
    null,
  );
}

export const accuracyTone = (accuracy: number) => (accuracy >= 0.6 ? "is-up" : accuracy < 0.45 ? "is-down" : "");

// Behavior behind the archetype (lib/activity.ts). "Positions" = every Pulse
// position opened (running totals on users.pulsePositions etc., since
// settlement clears them) plus closed Portfolio positions.
// `pulseShare` = Arena rounds ÷ (rounds + closed Portfolio positions);
// `avgHoldHours` = mean round length / Portfolio position hold;
// `positions` = how many positions; `fadeShare` = shorts ÷ positions;
// `avgLeverage` = mean leverage over every position (Pulse 100×/500×/1000×,
// Portfolio 1–5×, spot 1×), null before any is recorded.
export type TradingStyle = { pulseShare: number; avgHoldHours: number; positions: number; fadeShare: number; avgLeverage: number | null };

export type ArchetypeId = "daredevil" | "contrarian" | "patient" | "swift";

export const ARCHETYPE_NAMES: Record<ArchetypeId, string> = {
  swift: "The Swift",
  patient: "The Patient",
  contrarian: "The Contrarian",
  daredevil: "The Daredevil",
};

/** The archetype plus the measured number that earned it ("Averages 640× leverage"). */
export type Archetype = { id: ArchetypeId; detail: string };

// Fewer positions than this is too few to rate leverage or shorting.
const MIN_POSITIONS = 5;
const pct = (share: number) => `${Math.round(share * 100)}%`;

// First rule that matches wins, most distinctive first: a 1000× scalper is a
// Daredevil before a Swift. Daredevil's bar sits at Pulse's middle leverage
// (500×), so it means mostly 500×–1000× fills. No match → no archetype shown.
const ARCHETYPE_RULES: { id: ArchetypeId; matches: (style: TradingStyle) => boolean; detail: (style: TradingStyle) => string }[] = [
  {
    id: "daredevil",
    matches: (style) => style.positions >= MIN_POSITIONS && (style.avgLeverage ?? 0) >= 500,
    detail: (style) => `Averages ${Math.round(style.avgLeverage ?? 0)}× leverage`,
  },
  {
    id: "contrarian",
    matches: (style) => style.positions >= MIN_POSITIONS && style.fadeShare >= 0.55,
    detail: (style) => `${pct(style.fadeShare)} of positions short`,
  },
  {
    id: "patient",
    matches: (style) => style.avgHoldHours >= 48,
    detail: (style) => `Averages ${(style.avgHoldHours / 24).toFixed(1)}-day holds`,
  },
  {
    id: "swift",
    matches: (style) => style.pulseShare >= 0.6,
    detail: (style) => `${pct(style.pulseShare)} Arena rounds`,
  },
];

export function archetypeFor(style: TradingStyle | undefined): Archetype | null {
  const rule = style && ARCHETYPE_RULES.find((candidate) => candidate.matches(style));
  return style && rule ? { id: rule.id, detail: rule.detail(style) } : null;
}

// Pinned highlight: up to three pinned wins in gold. You pin won Arena
// matches from the match history; the "omen" kind (a fulfilled call) has no
// saved form yet.
export const MAX_PINS = 3;

export type Highlight =
  | { kind: "omen"; id: string; asset: string; side: "LONG" | "SHORT"; leverage: number; roi: number; text: string; date: string }
  | { kind: "match"; id: string; asset: string; opponent: string; round: string; profit: number; net: number; date: string };

// Pinnable = a win that also made money (a "won" round can still be red if the opponent lost more).
export const isPinnableMatch = (match: { result: string; yourProfit: number | null }) =>
  match.result === "won" && (match.yourProfit ?? 0) > 0;

// `market` is a Pulse market ("btc") or a Portfolio token symbol. A Pulse
// round keeps only its P&L, so it has no side/leverage; spot has no side.
export type BestTrade =
  | { kind: "pulse"; market: Market | string; roi: number; date: string }
  | { kind: "spot"; market: string; roi: number; date: string }
  | { kind: "leverage"; market: string; side: Side; leverage: number; roi: number; date: string };

// All-time records for the KPI strip (app/profile/[handle]/ProfileKpis.tsx),
// from what the account played (lib/activity.ts), with null where there's nothing to show yet.
export type ProfileRecords = {
  bestTrade: BestTrade | null;
  // Most wins in a row: fulfilled calls, or Arena rounds when `unit` says so.
  longestStreak: number;
  // Fraction of settled calls fulfilled / rounds won; null before any.
  winRate: number | null;
  calls: number;
  unit?: "rounds";
  // Best settled 24h Portfolio session, % of its starting balance, out of `sessions`.
  bestSession: number | null;
  sessions: number;
  // Mean leverage over every position ever opened (TradingStyle.avgLeverage), out of `positions`; null before any.
  avgLeverage: number | null;
  positions: number;
  duelsWon: number;
};
