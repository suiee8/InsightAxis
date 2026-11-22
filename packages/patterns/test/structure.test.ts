import { describe, expect, it } from "vitest";
import { PatternSuite } from "../src";
import { MIN, of, run, zig } from "./helpers";

// All fixtures run through zig(): straight legs, wick 0.25, so a vertex at a high has high = price + 0.25 and a
// vertex at a low has low = price - 0.25. Swings need 3 bars on each side, so a swing at bar p is known at p + 3.

describe("swings", () => {
  // 16 flat bars (ATR warm-up), then legs of about 20 points.
  const bars = zig([[0, 100], [16, 100], [26, 120], [36, 102], [46, 125], [56, 105], [60, 110]]);

  it("finds each pivot, `right` bars after it, with HH / HL labels", () => {
    const sw = of(run(bars), "swing").map((e) => e.swing);
    expect(sw.map((s) => [s.kind, s.index, s.confirmedIndex, s.price, s.label])).toEqual([
      ["high", 26, 29, 120.25, null],
      ["low", 36, 39, 101.75, null],
      ["high", 46, 49, 125.25, "HH"],
      ["low", 56, 59, 104.75, "HL"],
    ]);
    expect(sw[0]?.t).toBe(26 * MIN);
    expect(sw[0]?.confirmedT).toBe(29 * MIN);
  });

  it("emits a swing on the bar that confirms it, not earlier", () => {
    const suite = new PatternSuite();
    const seen: number[] = [];
    bars.forEach((b, i) => {
      if (suite.next(b).some((e) => e.layer === "swing")) seen.push(i);
    });
    expect(seen).toEqual([29, 39, 49, 59]);
  });

  it("ignores a pullback smaller than minAtr but keeps it when the filter is lowered", () => {
    // 100 -> 116 (bar 24), a slow half-point dip over 4 bars, then on to 130. The dip is a pivot but only 1.0 below the high.
    const wiggle = zig([[0, 100], [16, 100], [24, 116], [28, 115.5], [36, 130], [46, 108]]);
    const strict = of(run(wiggle), "swing").map((e) => e.swing);
    expect(strict.some((s) => s.kind === "low" && s.index === 28)).toBe(false);
    const loose = new PatternSuite({ ...new PatternSuite().params, swings: { left: 3, right: 3, minAtr: 0.3 } }).load(wiggle);
    expect(of(loose, "swing").some((e) => e.swing.kind === "low" && e.swing.index === 28)).toBe(true);
  });

  it("a flat top is one swing, on its first bar (strictly above the left side, not below the right)", () => {
    const flat = zig([[0, 100], [16, 100], [26, 120], [34, 120], [44, 100]]);
    const highs = of(run(flat), "swing").filter((e) => e.swing.kind === "high");
    expect(highs.map((e) => e.swing.index)).toEqual([26]);
  });
});

describe("market structure: BOS and CHoCH", () => {
  const bars = zig([
    [0, 100],
    [16, 100],
    [26, 120], // swing high H1 120.25, known at 29
    [36, 108], // swing low L1 107.75, known at 39
    [46, 130], // H2 130.25 (HH)
    [56, 112], // L2 111.75 (HL)
    [66, 126], // H3 126.25 (LH)
    [76, 100], // L3 99.75 (LL)
    [86, 118], // H4 118.25
    [96, 92],
  ]);
  const events = of(run(bars), "structure");

  it("reports BOS up, CHoCH down and BOS down on the bars that close beyond the swing", () => {
    // 36 -> 46 climbs 2.2 per bar: bar 42 closes at 121.2, the first close above H1 (120.25). No trend yet: BOS.
    // 66 -> 76 falls 2.6 per bar: bar 72 closes at 110.4, the first close below L2 (111.75), against the up-trend: CHoCH.
    // 86 -> 96 falls 2.6 per bar: bar 94 closes at 97.2, below L3 (99.75) in a down-trend: BOS.
    expect(events.map((e) => [e.kind, e.dir, e.index, e.level, e.from.index, e.trend])).toEqual([
      ["BOS", "up", 42, 120.25, 26, "up"],
      ["CHoCH", "down", 72, 111.75, 56, "down"],
      ["BOS", "down", 94, 99.75, 76, "down"],
    ]);
  });

  it("a wick through the swing does not count, only a close", () => {
    // Same as above but bar 42 and its neighbours keep their closes below H1: only the wick pokes through.
    const wick = zig([[0, 100], [16, 100], [26, 120], [36, 108], [46, 119.5], [56, 105]]);
    const poked = wick.map((b, i) => (i === 44 ? { ...b, h: 123 } : b));
    // (The later fall to 105 does close below L1, which is a legitimate BOS down; only upward breaks are ruled out.)
    expect(of(run(poked), "structure").filter((e) => e.dir === "up")).toHaveLength(0);
  });

  it("a broken swing is used up and cannot fire again", () => {
    const again = zig([[0, 100], [16, 100], [26, 120], [36, 108], [46, 130], [50, 124], [60, 131]]);
    const up = of(run(again), "structure").filter((e) => e.level === 120.25);
    expect(up).toHaveLength(1);
  });

  it("the mirror image gives the mirrored events", () => {
    const flipped = of(run(bars.map((b) => ({ ...b, o: 220 - b.o, c: 220 - b.c, h: 220 - b.l, l: 220 - b.h }))), "structure");
    expect(flipped.map((e) => [e.kind, e.dir, e.index, e.level])).toEqual([
      ["BOS", "down", 42, 220 - 120.25],
      ["CHoCH", "up", 72, 220 - 111.75],
      ["BOS", "up", 94, 220 - 99.75],
    ]);
  });
});
