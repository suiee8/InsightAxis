import { describe, expect, it } from "vitest";
import { PatternBook, PatternSuite, type PatternEvent } from "../src";
import { bar, mirror, run, walk } from "./helpers";

const BARS = walk(4000, 11);

describe("suite properties on 4000 random-walk bars", () => {
  const all = run(BARS);

  it("every layer produces events (the properties below are not vacuous)", () => {
    const book = new PatternBook();
    book.add(all);
    const c = book.counts();
    expect(c.swing).toBeGreaterThan(100);
    expect(c.structure).toBeGreaterThan(30);
    expect(c.sweep).toBeGreaterThan(5);
    expect(c.zone).toBeGreaterThan(5);
    expect(c.candle).toBeGreaterThan(100);
    expect(c.chart).toBeGreaterThan(0);
  });

  it("is deterministic", () => {
    expect(JSON.stringify(run(BARS))).toBe(JSON.stringify(all));
  });

  it("is time-ordered, and each event sits on the closed bar where it became known", () => {
    let last = -1;
    for (const e of all) {
      expect(e.index).toBeGreaterThanOrEqual(last);
      last = e.index;
      expect(e.t).toBe((BARS[e.index] as { t: number }).t);
      if (e.layer === "swing") expect(e.swing.confirmedIndex).toBe(e.index);
    }
  });

  it("has no lookahead and no repaint: events from a prefix are exactly the first events of the full run", () => {
    for (const k of [400, 1234, 2999]) {
      const prefix = run(BARS.slice(0, k));
      const fromFull = all.filter((e) => e.index < k);
      expect(JSON.stringify(prefix)).toBe(JSON.stringify(fromFull));
      expect(prefix.length).toBeGreaterThan(0);
    }
  });

  it("feeding bars one at a time gives the same events as the batch", () => {
    const s = new PatternSuite();
    const out: PatternEvent[] = [];
    for (const b of BARS) out.push(...s.next(b));
    expect(JSON.stringify(out)).toBe(JSON.stringify(all));
  });

  it("event ids are unique", () => {
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
  });

  it("an upside-down market gives the mirrored events: same bars, swapped sides and names", () => {
    const flipped = run(mirror(BARS, 400));
    const side = (e: PatternEvent): string => {
      switch (e.layer) {
        case "swing":
          return `${e.t}|swing|${e.swing.kind === "high" ? "low" : "high"}|${e.swing.price === 0 ? 0 : 400 - e.swing.price}`;
        case "structure":
          return `${e.t}|${e.kind}|${e.dir === "up" ? "down" : "up"}|${400 - e.level}`;
        case "sweep":
          return `${e.t}|sweep|${e.side === "high" ? "low" : "high"}|${400 - e.level}|${e.touches}`;
        case "zone":
          return `${e.t}|${e.kind}|${e.zone.side === "demand" ? "supply" : "demand"}|${e.zone.t0}`;
        case "candle":
          return `${e.t}|${MIRROR_NAME[e.kind] ?? e.kind}`;
        case "chart":
          return `${e.t}|${MIRROR_CHART[e.kind] ?? e.kind}|${e.dir === "bull" ? "bear" : "bull"}`;
      }
    };
    const own = (e: PatternEvent): string => {
      switch (e.layer) {
        case "swing":
          return `${e.t}|swing|${e.swing.kind}|${e.swing.price}`;
        case "structure":
          return `${e.t}|${e.kind}|${e.dir}|${e.level}`;
        case "sweep":
          return `${e.t}|sweep|${e.side}|${e.level}|${e.touches}`;
        case "zone":
          return `${e.t}|${e.kind}|${e.zone.side}|${e.zone.t0}`;
        case "candle":
          return `${e.t}|${e.kind}`;
        case "chart":
          return `${e.t}|${e.kind}|${e.dir}`;
      }
    };
    expect(flipped.map(own).sort()).toEqual(all.map(side).sort());
  });
});

const MIRROR_NAME: Record<string, string> = {
  hammer: "shooting-star",
  "shooting-star": "hammer",
  "hanging-man": "inverted-hammer",
  "inverted-hammer": "hanging-man",
  "bullish-engulfing": "bearish-engulfing",
  "bearish-engulfing": "bullish-engulfing",
  "bullish-harami": "bearish-harami",
  "bearish-harami": "bullish-harami",
  "piercing-line": "dark-cloud-cover",
  "dark-cloud-cover": "piercing-line",
  "morning-star": "evening-star",
  "evening-star": "morning-star",
  "three-white-soldiers": "three-black-crows",
  "three-black-crows": "three-white-soldiers",
  "bullish-marubozu": "bearish-marubozu",
  "bearish-marubozu": "bullish-marubozu",
  "tweezer-top": "tweezer-bottom",
  "tweezer-bottom": "tweezer-top",
  "dragonfly-doji": "gravestone-doji",
  "gravestone-doji": "dragonfly-doji",
  "bullish-outside-bar": "bearish-outside-bar",
  "bearish-outside-bar": "bullish-outside-bar",
};
const MIRROR_CHART: Record<string, string> = {
  "double-top": "double-bottom",
  "double-bottom": "double-top",
  "head-and-shoulders": "inverse-head-and-shoulders",
  "inverse-head-and-shoulders": "head-and-shoulders",
  "ascending-triangle": "descending-triangle",
  "descending-triangle": "ascending-triangle",
  "triple-top": "triple-bottom",
  "triple-bottom": "triple-top",
  "rising-wedge": "falling-wedge",
  "falling-wedge": "rising-wedge",
  "bullish-flag": "bearish-flag",
  "bearish-flag": "bullish-flag",
  "bullish-pennant": "bearish-pennant",
  "bearish-pennant": "bullish-pennant",
  "ascending-channel": "descending-channel",
  "descending-channel": "ascending-channel",
  "cup-and-handle": "inverse-cup-and-handle",
  "inverse-cup-and-handle": "cup-and-handle",
};

describe("suite guards", () => {
  it("refuses a forming bar and out-of-order bars", () => {
    const s = new PatternSuite();
    expect(() => s.next({ ...bar(0, 1, 2, 0.5, 1.5), closed: false })).toThrow();
    s.next(bar(1, 1, 2, 0.5, 1.5));
    expect(() => s.next(bar(1, 1, 2, 0.5, 1.5))).toThrow();
  });

  it("load skips a trailing forming bar", () => {
    const s = new PatternSuite();
    s.load([bar(0, 1, 2, 0.5, 1.5), { ...bar(1, 1, 2, 0.5, 1.5), closed: false }]);
    expect(s.length).toBe(1);
  });
});

describe("PatternBook", () => {
  it("between() returns events in a time range and recent() the newest first", () => {
    const all = run(BARS.slice(0, 1500));
    const book = new PatternBook();
    book.add(all);
    const t0 = (BARS[500] as { t: number }).t;
    const t1 = (BARS[800] as { t: number }).t;
    const got = book.between("swing", t0, t1);
    expect(got.length).toBeGreaterThan(5);
    expect(got.every((e) => e.t >= t0 && e.t <= t1)).toBe(true);
    expect(got.length).toBe(all.filter((e) => e.layer === "swing" && e.t >= t0 && e.t <= t1).length);
    const r = book.recent(["structure", "sweep"], 5);
    expect(r).toHaveLength(5);
    expect(r.map((e) => e.t)).toEqual([...r.map((e) => e.t)].sort((a, b) => b - a));
  });
});
