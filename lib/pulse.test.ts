import { describe, expect, it } from "vitest";
import { isPulseLeverage, PULSE_LEVERAGE_OPTIONS } from "./pulse";

describe("Pulse leverage", () => {
  it("offers and accepts only the supported multipliers", () => {
    expect(PULSE_LEVERAGE_OPTIONS).toEqual([100, 500, 1000]);
    expect(PULSE_LEVERAGE_OPTIONS.every(isPulseLeverage)).toBe(true);
    expect(isPulseLeverage(10000)).toBe(false);
  });
});
