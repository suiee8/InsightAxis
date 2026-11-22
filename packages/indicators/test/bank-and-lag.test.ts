import { describe, expect, it } from "vitest";
import { Ema, Hma, IndicatorBank, Wma, emaLag, hmaLag, wilderLag, wmaLag, type Bar, type IndicatorSpec } from "../src";
import * as ref from "./reference";

const SPECS: IndicatorSpec[] = [
  { kind: "hma", period: 21 },
  { kind: "rsi", period: 14 },
  { kind: "macd", fast: 12, slow: 26, signal: 9 },
  { kind: "ha" },
];

function bars(n: number, seed = 5): Bar[] {
  const c = ref.randomWalk(n + 1, seed, 60000);
  return c.slice(1).map((close, i) => {
    const o = c[i] as number;
    return { t: i * 60_000, o, h: Math.max(o, close) * 1.001, l: Math.min(o, close) * 0.999, c: close, v: 1 + i, closed: true };
  });
}

describe("IndicatorBank", () => {
  it("load() with a forming last bar equals commit-all then peek", () => {
    const bs = bars(600);
    const forming = { ...(bs.at(-1) as Bar), closed: false };
    const loaded = new IndicatorBank(SPECS).load([...bs.slice(0, -1), forming]);

    const b = new IndicatorBank(SPECS);
    const rows = bs.slice(0, -1).map((x) => b.commit(x));
    rows.push(b.peek(forming));
    loaded.forEach((col, c) => expect(Array.from(col)).toEqual(rows.map((r) => r[c])));
  });

  it("forming-bar ticks never change committed history", () => {
    const bs = bars(300);
    const b = new IndicatorBank(SPECS);
    b.load(bs.slice(0, 200));
    const before = b.peek(bs[200] as Bar);
    for (let k = 0; k < 50; k++) b.peek({ ...(bs[200] as Bar), c: 60000 + k * 13, closed: false });
    expect(b.peek(bs[200] as Bar)).toEqual(before);
    expect(b.commit(bs[200] as Bar)).toEqual(before);
  });

  it("amend() replaces the last closed bar exactly", () => {
    const bs = bars(300);
    const provisional = bs[250] as Bar;
    const authoritative: Bar = { ...provisional, c: provisional.c * 1.002, h: provisional.h * 1.003, v: provisional.v + 3 };

    const b = new IndicatorBank(SPECS);
    b.load(bs.slice(0, 250));
    b.commit(provisional);
    const amended = b.amend(authoritative);
    const next = b.peek(bs[251] as Bar);

    const clean = new IndicatorBank(SPECS);
    const cols = clean.load([...bs.slice(0, 250), authoritative]);
    expect(amended).toEqual(cols.map((c) => c[250]));
    expect(next).toEqual(clean.peek(bs[251] as Bar));
  });

  it("rejects out-of-order commits and invalid amends", () => {
    const bs = bars(50);
    const b = new IndicatorBank(SPECS);
    b.load(bs.slice(0, 40));
    expect(() => b.commit(bs[10] as Bar)).toThrow();
    expect(() => b.amend(bs[20] as Bar)).toThrow();
  });

  it("columns and metadata describe every output, with lag and no repaint", () => {
    const b = new IndicatorBank(SPECS);
    expect(b.columns.map((c) => `${c.indicator}.${c.output}`)).toEqual([
      "hma:21.value",
      "rsi:14.value",
      "macd:12:26:9.macd",
      "macd:12:26:9.signal",
      "macd:12:26:9.hist",
      "macd:12:26:9.slope",
      "ha.o",
      "ha.h",
      "ha.l",
      "ha.c",
    ]);
    expect(b.meta.every((m) => m.repaints === false)).toBe(true);
    expect(b.meta.find((m) => m.id === "hma:21")?.lag?.bars).toBeCloseTo(1 / 3, 12);
  });

  it("handles 100k bars in one pass quickly", () => {
    const bs = bars(100_000, 9);
    const t0 = performance.now();
    const cols = new IndicatorBank(SPECS).load(bs);
    const ms = performance.now() - t0;
    expect(cols[0]?.length).toBe(100_000);
    expect(ms).toBeLessThan(1500);
  });
});

/** Numeric impulse-response centroid of a streaming linear filter. */
function centroid(make: () => { next(x: number): number | null }, warm: number, horizon: number): number {
  const f = make();
  for (let i = 0; i < warm; i++) f.next(0);
  let num = 0;
  let den = 0;
  for (let k = 0; k < horizon; k++) {
    const y = f.next(k === 0 ? 1 : 0) ?? 0;
    num += k * y;
    den += y;
  }
  return num / den;
}

describe("effective lag (impulse-response centroid)", () => {
  it.each([5, 12, 26])("EMA(%i)", (n) => {
    expect(centroid(() => new Ema(n), n, 5000)).toBeCloseTo(emaLag(n), 6);
  });
  it.each([5, 10, 21])("WMA(%i)", (n) => {
    expect(centroid(() => new Wma(n), n, 200)).toBeCloseTo(wmaLag(n), 6);
  });
  it.each([9, 16, 21, 55])("HMA(%i)", (n) => {
    expect(centroid(() => new Hma(n), 2 * n, 400)).toBeCloseTo(hmaLag(n), 6);
  });
  it.each([14])("Wilder RMA(%i), the RSI smoother", (n) => {
    expect(centroid(() => new Ema(n, 1 / n), n, 20000)).toBeCloseTo(wilderLag(n), 6);
  });
});
