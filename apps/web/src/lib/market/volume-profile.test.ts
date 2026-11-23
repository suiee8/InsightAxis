import { describe, expect, it } from "vitest";
import { volumeProfile } from "./volume-profile";

describe("observed trade volume profile", () => {
  it("sums recorded sizes within the inclusive time range and assigns the maximum price to the last bin", () => {
    const bins = volumeProfile([
      { T: 5, p: 85, q: 7, seq: 1 },
      { T: 10, p: 100, q: 2, seq: 2 },
      { T: 15, p: 100, q: 3, seq: 3 },
      { T: 20, p: 116, q: 4, seq: 4 },
      { T: 21, p: 180, q: 1, seq: 5 },
    ], 10, 20);
    expect(bins).toHaveLength(16);
    expect(bins[0]).toEqual({ low: 100, high: 101, quantity: 5 });
    expect(bins.at(-1)).toEqual({ low: 115, high: 116, quantity: 4 });
    expect(bins.reduce((sum, bin) => sum + bin.quantity, 0)).toBe(9);
  });

  it("ignores invalid prints and returns one bin at a single observed price", () => {
    const trades = [
      { T: 10, p: 100, q: 2, seq: 1 },
      { T: 11, p: 120, q: -5, seq: 2 },
      { T: 12, p: NaN, q: 4, seq: 3 },
    ];
    expect(volumeProfile(trades, 10, 12)).toEqual([{ low: 100, high: 100, quantity: 2 }]);
    expect(volumeProfile(trades, 11, 12)).toEqual([]);
  });
});
