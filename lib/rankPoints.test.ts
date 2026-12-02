import { describe, expect, it, vi } from "vitest";

// These tests cover the full ladder, Diamond/Oracle extras included; the
// default (extras off) is tested at the bottom with a fresh module.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_RANK_EXTRA_REQUIREMENTS = "true";
});

import { divisionFloors, divisionFor, rankLabel, rankProgress, tierView, type TierStanding } from "@/app/lib/rank";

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

describe("rankProgress", () => {
  it("measures toward the next division inside a tier", () => {
    const p = rankProgress("Bronze III", 1000);
    expect(p.next).toEqual({ rank: "Silver I", at: 1500, tier: "silver" });
    expect(p.toGo).toBe(500);
    expect(p.fraction).toBe(0);
    expect(rankProgress("Bronze I", 250).fraction).toBe(0.5);
    expect(rankProgress("Bronze I", 250).next?.rank).toBe("Bronze II");
  });

  it("rounds fractional division edges up to whole Embers, matching divisionFor", () => {
    expect(divisionFloors("silver")).toEqual([1500, 1834, 2167]);
    expect(divisionFor("silver", 1833)).toBe("I");
    expect(divisionFor("silver", 1834)).toBe("II");
    expect(divisionFor("silver", 2167)).toBe("III");
  });

  it("names the requirements holding a full bar below Diamond", () => {
    const p = rankProgress("Platinum III", 9000);
    expect(p.fraction).toBe(1);
    expect(p.toGo).toBe(0);
    expect(p.heldBy).toEqual(["Top 10%", "100 rounds"]);
  });

  it("has no next rank at Oracle III", () => {
    expect(rankProgress("Oracle III", 1000)).toMatchObject({ next: null, fraction: 1, toGo: 0 });
  });

});

describe("tierView (ranks carousel)", () => {
  // A standing that clears every Diamond/Oracle requirement, so points alone decide.
  const elite = (points: number): TierStanding => ({ points, topPct: 0.5, matches: 500, recentWinRate: 80 });
  const view = (points: number, tier?: Parameters<typeof tierView>[0]) => {
    const rank = rankLabel(elite(points));
    const yours = tierView(tier ?? (rank.split(" ")[0].toLowerCase() as Parameters<typeof tierView>[0]), rank, points);
    return { rank, ...yours, states: yours.markers.map((m) => m.state) };
  };

  it.each([
    // points, rank, fill (0–1 along the track), status
    [0, "Bronze I", 0, "500 embers to Bronze II"],
    [499, "Bronze I", (499 / 500) / 3, "1 ember to Bronze II"],
    [500, "Bronze II", 1 / 3, "500 embers to Bronze III"],
    [1000, "Bronze III", 2 / 3, "500 embers to Silver I"],
    [1499, "Bronze III", (2 + 499 / 500) / 3, "1 ember to Silver I"],
    [1500, "Silver I", 0, "334 embers to Silver II"],
    [2167, "Silver III", 2 / 3, "333 embers to Gold I"],
    [12500, "Diamond III", 2 / 3, "2,500 embers to Oracle I"],
    [25000, "Oracle III", 1, "Top of the ladder"],
    [40000, "Oracle III", 1, "Top of the ladder"],
  ])("%i Embers → %s", (points, rank, fill, status) => {
    const v = view(points);
    expect(v.rank).toBe(rank);
    expect(v.relation).toBe("yours");
    expect(v.fill).toBeCloseTo(fill, 6);
    expect(v.you).toBeCloseTo(fill, 6);
    expect(v.status).toBe(status);
    expect(v.eyebrow).toBe(`You are ${rank}`);
    expect(v.emblemText).toBe(rank.split(" ")[1]);
  });

  it("marks reached / current / not-reached divisions and greys the next tier's I", () => {
    expect(view(1000).states).toEqual(["reached", "reached", "current", "next"]);
    expect(view(1500).states).toEqual(["current", "todo", "todo", "next"]);
    expect(view(1000).markers.map((m) => [m.rankName, m.at])).toEqual([
      ["Bronze I", 0], ["Bronze II", 500], ["Bronze III", 1000], ["Silver I", 1500],
    ]);
  });

  it("shows only three markers on Oracle, the last one open-ended", () => {
    const v = view(25000);
    expect(v.markers.map((m) => [m.at, m.orMore])).toEqual([[15000, false], [20000, false], [25000, true]]);
    expect(v.states).toEqual(["reached", "reached", "current"]);
  });

  it("fills lower tiers fully and leaves higher tiers empty", () => {
    const lower = view(1500, "bronze");
    expect(lower).toMatchObject({ relation: "cleared", fill: 1, you: null, eyebrow: "Cleared", status: "You passed this tier", emblemText: "B" });
    expect(lower.states).toEqual(["reached", "reached", "reached", "next"]);
    const higher = view(1500, "gold");
    expect(higher).toMatchObject({ relation: "locked", fill: 0, you: null, eyebrow: "Locked", status: "1,000 embers to unlock", emblemText: "G" });
    expect(higher.states).toEqual(["todo", "todo", "todo", "next"]);
  });

  it("lists Diamond and Oracle's extra requirements", () => {
    expect(view(0, "diamond").extra).toEqual(["Top 10%", "100 rounds"]);
    expect(view(0, "oracle").extra).toEqual(["Top 1%", "200 rounds", "55% won of last 50"]);
    expect(view(0, "platinum").extra).toEqual([]);
  });

  it("holds a player with the Embers but not Diamond's requirements at Platinum III, like rankProgress", () => {
    const rank = rankLabel({ points: 9000, topPct: 40, matches: 20, recentWinRate: 0 });
    expect(rank).toBe("Platinum III");
    const yours = tierView("platinum", rank, 9000);
    expect(yours).toMatchObject({ relation: "yours", fill: 1, status: "Diamond I also needs top 10% · 100 rounds" });
    expect(tierView("diamond", rank, 9000)).toMatchObject({ relation: "locked", fill: 0, status: "Needs top 10% · 100 rounds to unlock" });
    expect(tierView("oracle", rank, 9000).status).toBe("6,000 embers to unlock");
  });

  it("never draws a label below its own division", () => {
    expect(tierView("oracle", "Oracle III", 1000)).toMatchObject({ relation: "yours", fill: 1, you: 1, status: "Top of the ladder" });
  });
});

describe("with RANK_EXTRA_REQUIREMENTS off (the default)", () => {
  it("ranks on points alone", async () => {
    vi.stubEnv("NEXT_PUBLIC_RANK_EXTRA_REQUIREMENTS", "");
    vi.resetModules();
    const rank = await import("@/app/lib/rank");
    vi.unstubAllEnvs();
    expect(rank.RANK_EXTRA_REQUIREMENTS).toBe(false);
    expect(rank.rankLabel(standing(9000))).toBe("Diamond I");
    expect(rank.rankLabel(standing(50000))).toBe("Oracle III");
    expect(rank.rankProgress("Platinum III", 7000).heldBy).toEqual([]);
    expect(rank.tierView("oracle", "Diamond III", 14000).extra).toEqual([]);
  });
});
