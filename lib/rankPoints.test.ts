import { describe, expect, it } from "vitest";
import { divisionFor, rankLabel, rankOverride } from "@/app/lib/rank";

const standing = (points: number, extra: Partial<{ topPct: number; matches: number; recentWinRate: number }> = {}) => ({
  points,
  topPct: 100,
  matches: 0,
  recentWinRate: 0,
  ...extra,
});

describe("rankLabel", () => {
  it("puts a new account's 1,000 Embers at Bronze III", () => {
    expect(rankLabel(standing(0))).toBe("Bronze I");
    expect(rankLabel(standing(1000))).toBe("Bronze III");
  });

  it("splits each tier's band in thirds", () => {
    expect(rankLabel(standing(499))).toBe("Bronze I");
    expect(rankLabel(standing(500))).toBe("Bronze II");
    expect(rankLabel(standing(1499))).toBe("Bronze III");
    expect(rankLabel(standing(1500))).toBe("Silver I");
    expect(rankLabel(standing(2499))).toBe("Silver III");
    expect(rankLabel(standing(4000))).toBe("Platinum I");
  });

  it("holds Platinum III when Diamond's other requirements aren't met", () => {
    expect(rankLabel(standing(9000))).toBe("Platinum III");
    expect(rankLabel(standing(9000, { topPct: 10, matches: 100 }))).toBe("Diamond I");
  });

  it("gives Oracle fixed-width divisions", () => {
    const oracle = { topPct: 1, matches: 200, recentWinRate: 55 };
    expect(rankLabel(standing(15000, oracle))).toBe("Oracle I");
    expect(rankLabel(standing(20000, oracle))).toBe("Oracle II");
    expect(rankLabel(standing(99999, oracle))).toBe("Oracle III");
    expect(rankLabel(standing(20000, { ...oracle, recentWinRate: 54 }))).toBe("Diamond III");
  });

  it("divisionFor never goes below I", () => {
    expect(divisionFor("gold", 0)).toBe("I");
  });
});

describe("rankOverride", () => {
  it("matches handles in either form", () => {
    expect(rankOverride("@BKim")).toBe("Oracle III");
    expect(rankOverride("someone")).toBeUndefined();
    expect(rankOverride(null)).toBeUndefined();
  });
});
