import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ getDb: vi.fn() }));

import { EMPTY_ARCHIVE, foldRounds, type FoldRound } from "@/lib/arenaArchive";
import { RECENT_MATCHES } from "@/app/lib/rank";

const ME = "user_me";
const THEM = "user_them";

let n = 0;
function round(result: "W" | "L" | "T", profit: number | null, market = "btc"): FoldRound {
  n += 1;
  const seat = n % 2 ? 1 : 2;
  const mine = String(seat);
  const theirs = seat === 1 ? "2" : "1";
  return {
    player1UserId: seat === 1 ? ME : THEM,
    winner: result === "W" ? mine : result === "L" ? theirs : "tie",
    pulseProfit1: seat === 1 ? profit : -1,
    pulseProfit2: seat === 2 ? profit : -1,
    market,
    createdAt: new Date(Date.UTC(2026, 0, n)),
  };
}

// Folding history in any two oldest-first pieces must equal folding it whole —
// that's what lets lib/matchRetention.ts archive old rounds without moving a stat.
describe("foldRounds", () => {
  const history = [
    round("W", 50),
    round("W", 20, "eth"),
    round("T", 0),
    round("L", -30, "eth"),
    round("W", 80),
    round("W", 80, "hype"),
    round("W", null),
    round("L", -5),
    round("W", 10, "eth"),
  ];

  it("tracks streaks, the earliest best round and recent outcomes, from either seat", () => {
    const all = foldRounds(EMPTY_ARCHIVE, history, ME);
    expect(all).toMatchObject({ longestStreak: 3, trailingStreak: 1, bestProfit: 80, bestMarket: "btc", recent: "WLWWWLTWW" });
    expect(all.bestAt).toEqual(history[4].createdAt);
  });

  it("gives the same result however the history is split", () => {
    const whole = foldRounds(EMPTY_ARCHIVE, history, ME);
    for (let cut = 0; cut <= history.length; cut += 1) {
      expect(foldRounds(foldRounds(EMPTY_ARCHIVE, history.slice(0, cut), ME), history.slice(cut), ME)).toEqual(whole);
    }
  });

  it("keeps only the newest RECENT_MATCHES outcomes", () => {
    const many = Array.from({ length: RECENT_MATCHES + 7 }, (_, i) => round(i < 7 ? "L" : "W", 1));
    const folded = foldRounds(foldRounds(EMPTY_ARCHIVE, many.slice(0, 20), ME), many.slice(20), ME);
    expect(folded.recent).toBe("W".repeat(RECENT_MATCHES));
  });
});
