import { describe, expect, it } from "vitest";
import { negativeExpectancy, NEGATIVE_EXPECTANCY } from "./replay-warning";

describe("negative expectancy warning", () => {
  it("needs at least 30 trades and a mean R at or below zero", () => {
    expect(negativeExpectancy({ n: 48, mean_r: -0.12 })).toBe(true);
    expect(negativeExpectancy({ n: 30, mean_r: 0 })).toBe(true);
    expect(negativeExpectancy({ n: 30, mean_r: 0.01 })).toBe(false);
    expect(negativeExpectancy({ n: 29, mean_r: -2 })).toBe(false);
    expect(negativeExpectancy({ n: 100 })).toBe(false);
    expect(negativeExpectancy(null)).toBe(false);
    expect(negativeExpectancy(undefined)).toBe(false);
  });
  it("uses the agreed wording", () => {
    expect(NEGATIVE_EXPECTANCY).toBe("negative expectancy after costs in replay");
  });
});