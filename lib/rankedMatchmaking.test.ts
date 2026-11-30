import { describe, expect, it } from "vitest";
import { RANK_TIERS, tierForRank } from "@/app/lib/rank";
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
