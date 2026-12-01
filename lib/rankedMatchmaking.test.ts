import { describe, expect, it } from "vitest";
import { LADDER_GAP, RANK_TIERS, ladderGap, ladderPosition, tierForRank } from "@/app/lib/rank";
import { BOT_SKILL_BANDS, botSkillForTier } from "@/lib/bots";

describe("tierForRank", () => {
  it("pairs on tier, ignoring division", () => {
    expect(tierForRank("Gold I")).toBe("gold");
    expect(tierForRank("Gold V")).toBe("gold");
    expect(tierForRank("Oracle III")).toBe("oracle");
    expect(tierForRank("Oracle")).toBe("oracle");
  });

  it("falls back to bronze", () => {
    expect(tierForRank(null)).toBe("bronze");
    expect(tierForRank("")).toBe("bronze");
    expect(tierForRank("Wood II")).toBe("bronze");
  });
});

describe("ladderPosition", () => {
  it("counts one step per division across tiers", () => {
    expect(ladderPosition("Bronze I")).toBe(0);
    expect(ladderPosition("Bronze III")).toBe(2);
    expect(ladderPosition("Silver I")).toBe(3);
    expect(ladderPosition("Oracle III")).toBe(17);
  });

  it("puts high Bronze next to low Silver", () => {
    expect(ladderPosition("Silver I") - ladderPosition("Bronze III")).toBeLessThanOrEqual(LADDER_GAP.base);
  });

  it("reads bare tiers as I, caps divisions at III, and falls back to Bronze I", () => {
    expect(ladderPosition("Oracle")).toBe(15);
    expect(ladderPosition("Gold V")).toBe(ladderPosition("Gold III"));
    expect(ladderPosition(null)).toBe(0);
    expect(ladderPosition("Wood II")).toBe(1);
  });
});

describe("ladderGap", () => {
  it("starts at the base gap and widens with wait up to the max", () => {
    const step = LADDER_GAP.widenEverySeconds * 1000;
    expect(ladderGap(0)).toBe(LADDER_GAP.base);
    expect(ladderGap(step - 1)).toBe(LADDER_GAP.base);
    expect(ladderGap(step)).toBe(LADDER_GAP.base + 1);
    expect(ladderGap(60_000)).toBe(LADDER_GAP.max);
    expect(ladderGap(-5_000)).toBe(LADDER_GAP.base);
  });
});

describe("botSkillForTier", () => {
  it("maps persona skill into the tier's band", () => {
    for (const tier of RANK_TIERS) {
      const [lo, hi] = BOT_SKILL_BANDS[tier];
      expect(botSkillForTier(tier, 0)).toBeCloseTo(lo);
      expect(botSkillForTier(tier, 1)).toBeCloseTo(hi);
      expect(botSkillForTier(tier, 0.5)).toBeCloseTo((lo + hi) / 2);
    }
  });

  it("gets stronger as tiers climb", () => {
    const mids = RANK_TIERS.map((tier) => botSkillForTier(tier, 0.5));
    expect([...mids].sort((a, b) => a - b)).toEqual(mids);
  });

  it("keeps the persona's skill without a tier", () => {
    expect(botSkillForTier(null, 0.42)).toBe(0.42);
    expect(botSkillForTier("mystery", 0.42)).toBe(0.42);
  });
});
