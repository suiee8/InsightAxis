import { describe, expect, it } from "vitest";
import { DEFAULT_CHART, DEFAULT_SUITE, PatternSuite, lineAt } from "../src";
import { MIN, mirror, of, run, zig } from "./helpers";

// Fixtures are zig() legs: each leg is a straight line between its vertices, so the bar at which a close first goes
// through a level is worked out by hand in the comments. Patterns are reported only when a close goes through the
// neckline or boundary, on that bar.

const evs = (bars: ReturnType<typeof zig>) => of(run(bars), "chart");

describe("additional confirmed patterns", () => {
  it.each([
    ["triple-top", [[26, 120], [36, 106], [46, 120], [56, 106], [66, 120], [80, 96]], "triple-bottom"],
    ["range-breakout", [[26, 120], [36, 100], [46, 120], [56, 100], [70, 128]], "range-breakout"],
    ["ascending-channel", [[26, 120], [36, 100], [46, 124], [56, 104], [70, 134]], "descending-channel"],
    ["rising-wedge", [[26, 120], [36, 100], [46, 125], [56, 113], [60, 118], [68, 104]], "falling-wedge"],
    ["cup-and-handle", [[26, 120], [36, 100], [42, 96], [46, 95], [50, 96], [56, 100], [66, 120], [74, 114], [84, 125]], "inverse-cup-and-handle"],
  ] as const)("confirms %s at a close and mirrors its measured geometry", (kind, tail, inverse) => {
    const bars = zig([[0, 100], [16, 100], ...tail]);
    const event = evs(bars).find((e) => e.kind === kind);
    expect(event).toBeDefined();
    if (!event) return;
    expect(evs(bars.slice(0, event.index)).some((e) => e.id === event.id)).toBe(false);
    const mirrored = evs(mirror(bars)).find((e) => e.kind === inverse && e.index === event.index);
    expect(mirrored?.dir).toBe(event.dir === "bull" ? "bear" : "bull");
    expect(event.quality).toBeGreaterThan(0);
    expect(event.quality).toBeLessThanOrEqual(100);
    expect(mirrored?.quality).toBe(event.quality);
  });

  it.each([
    ["bullish-flag", [[42, 130], [50, 116], [58, 125], [66, 111], [80, 136]], "bearish-flag"],
    ["bullish-pennant", [[42, 130], [50, 112], [58, 125], [66, 117], [78, 139]], "bearish-pennant"],
  ] as const)("requires a preceding pole and a continuation close for %s", (kind, tail, inverse) => {
    const bars = zig([[0, 90], [10, 92], [20, 75], ...tail]);
    const event = evs(bars).find((e) => e.kind === kind);
    expect(event?.dir).toBe("bull");
    expect(evs(mirror(bars)).find((e) => e.kind === inverse)?.dir).toBe("bear");
    expect(evs(zig([[0, 124], [20, 124], ...tail])).some((e) => e.kind === kind)).toBe(false);
  });
});

describe("double top and double bottom", () => {
  // Highs at bars 26 (120.25) and 46 (120.75), the trough between them at bar 36 (low 99.75), then a fall.
  // 46 -> 58 falls 2.0417 per bar: the first close under 99.75 is bar 57 (98.04). Height = 120.5 - 99.75 = 20.75.
  const top = zig([[0, 100], [16, 100], [26, 120], [36, 100], [46, 120.5], [58, 96]]);

  it("is confirmed by the first close under the trough, with a measured-move target", () => {
    const e = evs(top).filter((x) => x.kind === "double-top");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ dir: "bear", index: 57 });
    expect(e[0]?.level).toBeCloseTo(99.75, 9);
    expect(e[0]?.target).toBeCloseTo(99.75 - 20.75, 9);
    expect(e[0]?.points.map((p) => p.t)).toEqual([26 * MIN, 36 * MIN, 46 * MIN]);
  });

  it("reports nothing while the pattern is only forming", () => {
    const forming = zig([[0, 100], [16, 100], [26, 120], [36, 100], [46, 120.5], [52, 108]]);
    expect(evs(forming)).toHaveLength(0);
  });

  it("is cancelled when price makes a clearly higher high instead", () => {
    const higher = zig([[0, 100], [16, 100], [26, 120], [36, 100], [46, 120.5], [52, 112], [62, 140], [80, 90]]);
    expect(evs(higher).filter((x) => x.kind === "double-top")).toHaveLength(0);
  });

  it("peaks that differ by more than 1 ATR are not equal", () => {
    const uneven = zig([[0, 100], [16, 100], [26, 120], [36, 100], [46, 126], [58, 96]]);
    expect(evs(uneven).filter((x) => x.kind === "double-top")).toHaveLength(0);
  });

  it("the mirror image is a double bottom confirmed by a close above the peak between", () => {
    const e = evs(mirror(top)).filter((x) => x.kind === "double-bottom");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ dir: "bull", index: 57 });
    expect(e[0]?.level).toBeCloseTo(220 - 99.75, 9);
    expect(e[0]?.target).toBeCloseTo(220 - 79, 9);
  });
});

describe("head and shoulders", () => {
  // Left shoulder 26 (120.25), neckline lows at 36 and 56 (both 107.75), head at 46 (130.25), right shoulder at 66 (121.25).
  // 66 -> 80 falls 2.0714 per bar: the first close under 107.75 is bar 73 (106.5). Height = 130.25 - 107.75 = 22.5.
  const hs = zig([[0, 100], [16, 100], [26, 120], [36, 108], [46, 130], [56, 108], [66, 121], [80, 92]]);

  it("is confirmed by the first close under the neckline; target is the head's height below it", () => {
    const e = evs(hs).filter((x) => x.kind === "head-and-shoulders");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ dir: "bear", index: 73 });
    expect(e[0]?.level).toBeCloseTo(107.75, 9);
    expect(e[0]?.target).toBeCloseTo(107.75 - 22.5, 9);
    expect(e[0]?.points).toHaveLength(5);
    expect(e[0]?.points.map((p) => p.t)).toEqual([26, 36, 46, 56, 66].map((i) => i * MIN));
  });

  it("needs a head clearly above both shoulders", () => {
    const flatHead = zig([[0, 100], [16, 100], [26, 120], [36, 108], [46, 121], [56, 108], [66, 120], [80, 92]]);
    expect(evs(flatHead).filter((x) => x.kind === "head-and-shoulders")).toHaveLength(0);
  });

  it("needs shoulders of similar height (within 35% of the head's height)", () => {
    const lopsided = zig([[0, 100], [16, 100], [26, 112], [36, 108], [46, 130], [56, 108], [66, 124], [80, 92]]);
    expect(evs(lopsided).filter((x) => x.kind === "head-and-shoulders")).toHaveLength(0);
  });

  it("a sloping neckline is extended: the break is a close under the line at that bar", () => {
    // Troughs at 36 (107.75) and 56 (103.75): the line falls 0.2 per bar, so at bar t it is 107.75 - 0.2 (t - 36).
    const sloped = zig([[0, 100], [16, 100], [26, 120], [36, 108], [46, 130], [56, 104], [66, 121], [80, 85]]);
    const e = evs(sloped).filter((x) => x.kind === "head-and-shoulders");
    expect(e).toHaveLength(1);
    const line = e[0]?.line as [{ t: number; p: number }, { t: number; p: number }];
    expect(e[0]?.level).toBeCloseTo(lineAt(line, (e[0]?.t as number)), 9);
    expect(e[0]?.level).toBeCloseTo(107.75 - 0.2 * ((e[0]?.index as number) - 36), 9);
  });

  it("the mirror image is an inverse head and shoulders, broken upwards", () => {
    const e = evs(mirror(hs)).filter((x) => x.kind === "inverse-head-and-shoulders");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ dir: "bull", index: 73 });
    expect(e[0]?.target).toBeCloseTo(220 - 85.25, 9);
  });
});

describe("triangles", () => {
  // Highs at 26 and 46 (both 120.25, flat), lows at 36 (99.75) and 56 (107.75): the lows rise 0.4 per bar.
  // Width at the first swing (bar 26): 120.25 - (99.75 - 4) = 24.5. Breakout up from bar 56 at 1.4286 per bar: the first close
  // over 120.25 is bar 65 (120.86). Target = 120.25 + 24.5.
  const asc = zig([[0, 100], [16, 100], [26, 120], [36, 100], [46, 120], [56, 108], [70, 128]]);

  it("ascending triangle: flat top, rising lows, confirmed by a close above the top", () => {
    const e = evs(asc).filter((x) => x.kind === "ascending-triangle");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ dir: "bull", index: 65 });
    expect(e[0]?.level).toBeCloseTo(120.25, 9);
    expect(e[0]?.target).toBeCloseTo(120.25 + 24.5, 9);
    expect(e[0]?.line2).not.toBeNull();
  });

  it("descending triangle is its mirror image, broken downwards", () => {
    const e = evs(mirror(asc)).filter((x) => x.kind === "descending-triangle");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ dir: "bear", index: 65 });
    expect(e[0]?.level).toBeCloseTo(220 - 120.25, 9);
  });

  it("symmetrical triangle: falling highs and rising lows, confirmed by a close through the upper line", () => {
    // Highs 26 (120.25) and 46 (116.25): -0.2 per bar. Lows 36 (99.75) and 56 (103.75): +0.2 per bar. Width at bar 26 = 22.5.
    // Up from bar 56 at 1.5714 per bar; the upper line at bar t is 120.25 - 0.2 (t - 26): the first close over it is bar 62 (113.43 vs 113.05).
    const sym = zig([[0, 100], [16, 100], [26, 120], [36, 100], [46, 116], [56, 104], [70, 126]]);
    const e = evs(sym).filter((x) => x.kind === "symmetrical-triangle");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ dir: "bull", index: 62 });
    expect(e[0]?.level).toBeCloseTo(113.05, 9);
    expect(e[0]?.target).toBeCloseTo(113.05 + 22.5, 9);
  });

  it("lines that widen are not a triangle", () => {
    const wide = zig([[0, 100], [16, 100], [26, 118], [36, 102], [46, 124], [56, 96], [70, 140]]);
    expect(evs(wide).filter((x) => x.kind.endsWith("triangle"))).toHaveLength(0);
  });

  it("a pattern is dropped when the break comes later than maxWait bars after its last swing", () => {
    // The last swing (bar 56) is known at 59; the break is at bar 65, 6 bars later.
    const quick = new PatternSuite({ ...DEFAULT_SUITE, chart: { ...DEFAULT_CHART, maxWait: 5 } });
    expect(of(quick.load(asc), "chart")).toHaveLength(0);
    const patient = new PatternSuite({ ...DEFAULT_SUITE, chart: { ...DEFAULT_CHART, maxWait: 6 } });
    expect(of(patient.load(asc), "chart").filter((x) => x.kind === "ascending-triangle")).toHaveLength(1);
  });
});
