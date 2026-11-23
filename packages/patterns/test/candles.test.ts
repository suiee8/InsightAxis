import { readFileSync } from "node:fs";
import type { Bar } from "@insightaxis/indicators";
import { describe, expect, it } from "vitest";
import { bar, of, run } from "./helpers";

// Every example is a hand-built set of bars. 20 flat bars (range 2, ATR 2) are followed by six bars that move
// 4 points each in one direction (the prior trend: 20 points over 5 bars, well over 1.5 ATR), then the pattern.
function scenario(lead: "down" | "up" | "none", tail: readonly (readonly [number, number, number, number])[]): { bars: Bar[]; last: number } {
  const bars: Bar[] = [];
  for (let i = 0; i < 20; i++) bars.push(bar(i, 100, 101, 99, 100));
  let p = 100;
  if (lead !== "none") {
    for (let i = 20; i < 26; i++) {
      const c = p + (lead === "down" ? -4 : 4);
      bars.push(bar(i, p, Math.max(p, c) + 0.5, Math.min(p, c) - 0.5, c));
      p = c;
    }
  }
  for (const [o, h, l, c] of tail) bars.push(bar(bars.length, o, h, l, c));
  return { bars, last: bars.length - 1 };
}
const names = (lead: "down" | "up" | "none", tail: readonly (readonly [number, number, number, number])[]): string[] => {
  const { bars, last } = scenario(lead, tail);
  return of(run(bars), "candle")
    .filter((e) => e.index === last)
    .map((e) => e.kind);
};

describe("candlestick patterns (hand-built examples; ATR is about 3 where it matters)", () => {
  it("describes doji variants and spinning tops without a directional signal", () => {
    expect(names("none", [[100, 100.3, 94, 100]])).toContain("dragonfly-doji");
    expect(names("none", [[100, 106, 99.7, 100]])).toContain("gravestone-doji");
    expect(names("none", [[100, 105, 97, 102]])).toContain("spinning-top");
  });

  it("reports outside-bar direction and the body share of the confirming range", () => {
    const { bars, last } = scenario("none", [[97, 105, 95, 104]]);
    expect(of(run(bars), "candle").find((event) => event.index === last && event.kind === "bullish-outside-bar"))
      .toMatchObject({ strength: 70, dir: "bull" });
    expect(names("none", [[104, 105, 95, 97]])).toContain("bearish-outside-bar");
  });
  it("hammer after a decline; the same shape after a rise is a hanging man", () => {
    expect(names("down", [[76, 76.5, 70, 76.2]])).toContain("hammer");
    expect(names("down", [[76, 76.5, 70, 76.2]])).not.toContain("hanging-man");
    expect(names("up", [[124, 124.5, 118, 124.2]])).toContain("hanging-man");
    expect(names("up", [[124, 124.5, 118, 124.2]])).not.toContain("hammer");
    expect(names("none", [[100, 100.5, 94, 100.2]])).not.toContain("hammer"); // no prior trend, no hammer
  });

  it("shooting star after a rise; inverted hammer after a decline", () => {
    expect(names("up", [[124, 130, 123.8, 124.2]])).toContain("shooting-star");
    expect(names("down", [[76, 82, 75.8, 76.2]])).toContain("inverted-hammer");
    expect(names("down", [[76, 82, 75.8, 76.2]])).not.toContain("shooting-star");
  });

  it("engulfing needs the body to go strictly past both ends of the previous opposite body, in any context", () => {
    expect(names("down", [[76, 76.5, 72.5, 73], [72.5, 78, 72, 77.5]])).toContain("bullish-engulfing");
    expect(names("up", [[124, 127.5, 123.5, 127], [127.5, 128, 122, 122.5]])).toContain("bearish-engulfing");
    // Bodies share an end (open of the second == close of the first): not strictly engulfing.
    expect(names("down", [[76, 76.5, 72.5, 73], [73, 78, 72.5, 77.5]])).not.toContain("bullish-engulfing");
    // Same colour: no.
    expect(names("down", [[72, 77, 71.5, 76], [71, 80, 70.5, 79]])).not.toContain("bullish-engulfing");
  });

  it("harami: a small body inside a long previous body of the opposite colour", () => {
    expect(names("down", [[76, 76.5, 70.5, 71], [72, 74.5, 71.8, 73.5]])).toContain("bullish-harami");
    expect(names("up", [[124, 129.5, 123.5, 129], [128, 128.5, 125.5, 126]])).toContain("bearish-harami");
    // The first body is short (under 0.8 ATR): no harami.
    expect(names("down", [[76.3, 76.8, 75.5, 76], [76.1, 76.4, 75.9, 76.2]])).not.toContain("bullish-harami");
  });

  it("piercing line and dark cloud cover", () => {
    expect(names("down", [[76, 76.5, 69.5, 70], [69, 75, 68.5, 74.5]])).toContain("piercing-line");
    expect(names("up", [[124, 130.5, 123.5, 130], [131, 131.5, 125, 126]])).toContain("dark-cloud-cover");
    // Closes below the midpoint of the first body (73): not piercing.
    expect(names("down", [[76, 76.5, 69.5, 70], [69, 72.5, 68.5, 72]])).not.toContain("piercing-line");
  });

  it("morning star and evening star", () => {
    expect(names("down", [[76, 76.5, 69.5, 70], [69.2, 69.8, 68.5, 69.5], [70, 75.5, 69.8, 75]])).toContain("morning-star");
    expect(names("up", [[124, 130.5, 123.5, 130], [130.8, 131.5, 130.2, 131], [130.5, 131, 124.5, 125]])).toContain("evening-star");
    // The last bar closes below the midpoint of the first body: no morning star.
    expect(names("down", [[76, 76.5, 69.5, 70], [69.2, 69.8, 68.5, 69.5], [70, 72, 69.8, 71.5]])).not.toContain("morning-star");
  });

  it("three white soldiers and three black crows", () => {
    expect(
      names("none", [
        [100, 103.5, 99.9, 103],
        [101.5, 106.5, 101.4, 106],
        [104, 109.5, 103.9, 109],
      ]),
    ).toContain("three-white-soldiers");
    expect(
      names("none", [
        [100, 100.1, 96.5, 97],
        [98.5, 98.6, 93.5, 94],
        [96, 96.1, 90.5, 91],
      ]),
    ).toContain("three-black-crows");
    // The third bar opens above the previous close: not a soldier.
    expect(
      names("none", [
        [100, 103.5, 99.9, 103],
        [101.5, 106.5, 101.4, 106],
        [107, 111.5, 106.9, 111],
      ]),
    ).not.toContain("three-white-soldiers");
  });

  it("marubozu, doji and inside bar", () => {
    expect(names("none", [[100, 104.1, 100, 104]])).toContain("bullish-marubozu");
    expect(names("none", [[104, 104, 99.9, 100]])).toContain("bearish-marubozu");
    expect(names("none", [[100, 103, 97, 100.1]])).toContain("doji");
    expect(names("none", [[100, 100.3, 99.8, 100.1]])).not.toContain("doji"); // range under 0.5 ATR
    expect(names("none", [[76, 78, 74, 77], [76.5, 77.5, 74.5, 75]])).toContain("inside-bar");
  });

  it("tweezer top and bottom: matching highs (lows) within 0.05 ATR after a trend", () => {
    expect(names("up", [[124, 128, 123.5, 127.8], [127.9, 128.02, 124, 124.5]])).toContain("tweezer-top");
    expect(names("down", [[76, 76.5, 72, 72.2], [72.1, 76, 71.98, 75.5]])).toContain("tweezer-bottom");
    expect(names("up", [[124, 128, 123.5, 127.8], [127.9, 129, 124, 124.5]])).not.toContain("tweezer-top");
  });

  it("an event carries the bar count and sits on the last bar of the pattern", () => {
    const { bars, last } = scenario("down", [[76, 76.5, 69.5, 70], [69.2, 69.8, 68.5, 69.5], [70, 75.5, 69.8, 75]]);
    const e = of(run(bars), "candle").find((x) => x.kind === "morning-star");
    expect(e).toMatchObject({ dir: "bull", bars: 3, index: last });
  });
});

describe("engulfing against TA-Lib CDLENGULFING (strict engulfing = its +/-100 output)", () => {
  const fx = JSON.parse(readFileSync(new URL("./fixtures/candles-talib.json", import.meta.url), "utf-8")) as {
    open: number[];
    high: number[];
    low: number[];
    close: number[];
    CDLENGULFING: number[];
  };
  it("matches on all 4000 bars (the weak +/-80 variant, shared endpoint, is excluded by our strict rule)", () => {
    const bars = fx.close.map((c, i) => bar(i, fx.open[i] as number, fx.high[i] as number, fx.low[i] as number, c));
    const ev = of(run(bars), "candle");
    const mine = new Map<number, number>();
    for (const e of ev) {
      if (e.kind === "bullish-engulfing") mine.set(e.index, 100);
      if (e.kind === "bearish-engulfing") mine.set(e.index, -100);
    }
    let compared = 0;
    fx.CDLENGULFING.forEach((v, i) => {
      if (i < 15) return; // our engines wait for the ATR
      compared++;
      const want = Math.abs(v) === 100 ? v : 0;
      expect(mine.get(i) ?? 0, `bar ${i}`).toBe(want);
    });
    expect(compared).toBeGreaterThan(3900);
    expect([...mine.values()].filter((x) => x === 100).length).toBeGreaterThan(100);
    expect([...mine.values()].filter((x) => x === -100).length).toBeGreaterThan(100);
  });
});
