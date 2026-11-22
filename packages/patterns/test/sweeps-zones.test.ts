import { describe, expect, it } from "vitest";
import { PatternBook } from "../src";
import { MIN, bar, mirror, of, run, zig } from "./helpers";

// ---- liquidity sweeps ------------------------------------------------------------------------------------
// Base series: swing high at bar 26 (120.25, known at 29), swing low at 36, then a climb to 116 at bar 46.
const base = zig([[0, 100], [16, 100], [26, 120], [36, 108], [46, 116]]);

describe("liquidity sweeps", () => {
  it("a wick through a swing high that closes back below it is a sweep, reported on that bar", () => {
    // Bar 47 trades up to 122 (1.75 above 120.25) and closes at 117.
    const bars = [...base, bar(47, 116, 122, 115.5, 117)];
    const s = of(run(bars), "sweep");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ side: "high", level: 120.25, extreme: 122, penetration: 1.75, bars: 1, touches: 1, index: 47, poolT: 26 * MIN });
    expect(s[0]?.penetrationAtr).toBeGreaterThan(0.3);
  });

  it("a close back inside within three bars still counts; the bar count says how long it took", () => {
    const bars = [...base, bar(47, 116, 122, 115.5, 121), bar(48, 121, 121.5, 117, 118)];
    const s = of(run(bars), "sweep");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ index: 48, bars: 2, extreme: 122 });
  });

  it("no close back inside in three bars is a breakout, not a sweep, and the pool is used up", () => {
    const bars = [...base, bar(47, 116, 122, 115.5, 121), bar(48, 121, 123, 120.5, 122), bar(49, 122, 124, 121, 123), bar(50, 123, 123.5, 117, 118)];
    expect(of(run(bars), "sweep")).toHaveLength(0);
  });

  it("a wick that barely touches the level (under 0.05 ATR) is not a sweep", () => {
    const bars = [...base, bar(47, 116, 120.3, 115.5, 117)];
    expect(of(run(bars), "sweep")).toHaveLength(0);
  });

  it("two swing highs within 0.1 ATR (here 0.05 apart) form one pool of equal highs: touches 2, level at the higher one", () => {
    const eq = zig([[0, 100], [16, 100], [26, 120], [36, 108], [46, 119.95], [56, 108]]);
    const bars = [...eq, bar(57, 109, 122, 108.2, 110)];
    const s = of(run(bars), "sweep");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ side: "high", touches: 2, level: 120.25, index: 57 });
  });

  it("a swing low swept and reclaimed is the mirror image", () => {
    const flipped = mirror([...base, bar(47, 116, 122, 115.5, 117)]);
    const s = of(run(flipped), "sweep");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ side: "low", level: 220 - 120.25, extreme: 220 - 122, index: 47 });
  });

  it("a pool is swept once", () => {
    const bars = [...base, bar(47, 116, 122, 115.5, 117), bar(48, 117, 122.5, 116, 118)];
    expect(of(run(bars), "sweep")).toHaveLength(1);
  });
});

// ---- supply and demand zones -------------------------------------------------------------------------------------
// 16 flat bars: open = close = 100, range 99.75..100.25, so ATR = 0.5. Base = last flat bars.
const flat = (n: number) => Array.from({ length: n }, (_, i) => bar(i, 100, 100.25, 99.75, 100));

describe("supply and demand zones", () => {
  it("a base followed by a strong bullish impulse is a demand zone, created on the impulse bar", () => {
    // Bar 16: open 100, close 104 (body 4 of range 4.5), displacement 4 = 8 ATR (ATR 0.5 on bar 15).
    const bars = [...flat(16), bar(16, 100, 104.25, 99.75, 104)];
    const z = of(run(bars), "zone");
    expect(z).toHaveLength(1);
    expect(z[0]).toMatchObject({ kind: "zone-created", index: 16 });
    // The three flat bars before the impulse (13..15) form the base: bottom = lowest low, top = highest body top.
    expect(z[0]?.zone).toMatchObject({ side: "demand", bottom: 99.75, top: 100, baseBars: 3, impulseBars: 1, t0: 13 * MIN, t1: 15 * MIN });
    expect(z[0]?.zone.impulseAtr).toBeCloseTo(8, 9);
  });

  it("one impulse makes one zone, however many strong bars follow", () => {
    const bars = [...flat(16), bar(16, 100, 104.25, 99.75, 104), bar(17, 104, 108.25, 103.75, 108), bar(18, 108, 112.25, 107.75, 112)];
    expect(of(run(bars), "zone").filter((e) => e.kind === "zone-created")).toHaveLength(1);
  });

  it("a weak move (under 2 ATR) makes no zone", () => {
    const bars = [...flat(16), bar(16, 100, 100.9, 99.9, 100.8)];
    expect(of(run(bars), "zone")).toHaveLength(0);
  });

  it("a wide-range bar before the move is not a base", () => {
    const bars = [...flat(15), bar(15, 100, 103, 97, 100), bar(16, 100, 104.25, 99.75, 104)];
    expect(of(run(bars), "zone")).toHaveLength(0);
  });

  it("price coming back into the zone is a test (first time only); a close below it mitigates it", () => {
    const bars = [
      ...flat(16),
      bar(16, 100, 104.25, 99.75, 104),
      bar(17, 104, 110.25, 103.75, 110),
      bar(18, 110, 110.5, 105, 106), // not back yet
      bar(19, 106, 106.5, 99.9, 105), // low 99.9 <= top 100: entered, closed above the bottom: test
      bar(20, 105, 106, 99.8, 104), // enters again: no second event
      bar(21, 104, 104.5, 98, 99), // closes at 99 < 99.75: mitigated
      bar(22, 99, 99.5, 98, 99), // used up: nothing more
    ];
    const z = of(run(bars), "zone");
    expect(z.map((e) => [e.kind, e.index, e.touches])).toEqual([
      ["zone-created", 16, 0],
      ["zone-tested", 19, 1],
      ["zone-mitigated", 21, 2],
    ]);
  });

  it("the mirror image is a supply zone: top = highest high of the base, bottom = lowest body bottom", () => {
    const bars = mirror([...flat(16), bar(16, 100, 104.25, 99.75, 104)]);
    const z = of(run(bars), "zone");
    expect(z).toHaveLength(1);
    expect(z[0]?.zone).toMatchObject({ side: "supply", top: 220 - 99.75, bottom: 220 - 100, baseBars: 3 });
  });

  it("the book rebuilds each zone's state from its events", () => {
    const bars = [...flat(16), bar(16, 100, 104.25, 99.75, 104), bar(17, 104, 110.25, 103.75, 110), bar(18, 110, 110.5, 99.9, 105), bar(19, 105, 105.5, 98, 99)];
    const book = new PatternBook();
    book.add(run(bars));
    book.add(run(bars)); // replaying the same events changes nothing
    const states = [...book.zoneStates()];
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ touches: 1, testedT: 18 * MIN, mitigatedT: 19 * MIN });
    expect(book.counts().zone).toBe(3);
  });
});
