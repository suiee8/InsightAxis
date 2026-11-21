import { describe, expect, it } from "vitest";
import { Ema, HeikinAshi, Hma, Macd, Rsi, Wma, type Bar } from "../src";
import * as ref from "./reference";

const closes = ref.randomWalk(5000, 11, 60000);
const TOL = 1e-9;

function run<T>(ind: { next(x: number): T | null }, xs: readonly number[]): (T | null)[] {
  return xs.map((x) => ind.next(x));
}

describe("streaming == batch reference", () => {
  it.each([2, 3, 10, 21, 55])("WMA(%i)", (n) => {
    const got = run(new Wma(n), closes);
    const exp = ref.wma(closes, n);
    got.forEach((v, i) => ref.expectClose(v ?? Number.NaN, exp[i] as number, TOL, `WMA(${n})[${i}]`));
  });

  it.each([1, 2, 9, 20, 200])("EMA(%i)", (n) => {
    const got = run(new Ema(n), closes);
    const exp = ref.ema(closes, n);
    got.forEach((v, i) => ref.expectClose(v ?? Number.NaN, exp[i] as number, TOL, `EMA(${n})[${i}]`));
  });

  it.each([2, 4, 9, 21, 55])("HMA(%i)", (n) => {
    const got = run(new Hma(n), closes);
    const exp = ref.hma(closes, n);
    got.forEach((v, i) => ref.expectClose(v ?? Number.NaN, exp[i] as number, TOL, `HMA(${n})[${i}]`));
  });

  it.each([2, 7, 14, 30])("RSI(%i)", (n) => {
    const flat = [...closes.slice(0, 50), ...Array<number>(40).fill(closes[49] as number), ...closes.slice(50)];
    const got = run(new Rsi(n), flat);
    const exp = ref.rsi(flat, n);
    got.forEach((v, i) => ref.expectClose(v ?? Number.NaN, exp[i] as number, TOL, `RSI(${n})[${i}]`));
  });

  it("MACD(12,26,9) and swapped periods", () => {
    const exp = ref.macd(closes, 12, 26, 9);
    for (const m of [new Macd(12, 26, 9), new Macd(26, 12, 9)]) {
      run(m, closes).forEach((v, i) => {
        ref.expectClose(v?.macd ?? Number.NaN, exp.macd[i] as number, TOL, `macd[${i}]`);
        ref.expectClose(v?.signal ?? Number.NaN, exp.signal[i] as number, TOL, `signal[${i}]`);
        ref.expectClose(v?.hist ?? Number.NaN, exp.hist[i] as number, TOL, `hist[${i}]`);
      });
    }
  });

  it("WMA running sums do not drift over 200k bars", () => {
    const long = ref.randomWalk(200_000, 3, 60000);
    const w = new Wma(21);
    let last: number | null = null;
    for (const x of long) last = w.next(x);
    const exp = ref.wma(long.slice(-21), 21).at(-1) as number;
    ref.expectClose(last as number, exp, 1e-12, "WMA drift");
  });
});

describe("peek() evaluates the forming bar without mutating state", () => {
  const makers: [string, () => { next(x: number): unknown; peek(x: number): unknown }][] = [
    ["EMA", () => new Ema(20)],
    ["WMA", () => new Wma(10)],
    ["HMA", () => new Hma(21)],
    ["RSI", () => new Rsi(14)],
    ["MACD", () => new Macd(12, 26, 9)],
  ];

  it.each(makers)("%s: peek(x) === next(x) and peeks leave no trace", (_name, make) => {
    const withPeeks = make();
    const clean = make();
    const xs = closes.slice(0, 400);
    xs.forEach((x, i) => {
      // Simulate several ticks of a forming bar before it closes at x.
      for (const jitter of [-35, 12, 4]) withPeeks.peek(x + jitter);
      const peeked = withPeeks.peek(x);
      const a = withPeeks.next(x);
      const b = clean.next(x);
      expect(a, `step ${i}`).toEqual(b);
      expect(peeked, `peek ${i}`).toEqual(a);
    });
  });

  it("clone() is independent of the original", () => {
    const prefix = closes.slice(0, 100);
    const h = new Hma(21);
    prefix.forEach((x) => h.next(x));
    const c = h.clone();
    // Advance the original only; the clone must still behave like a replay of `prefix`.
    [61000, 59000, 60500].forEach((x) => h.next(x));
    const replay = new Hma(21);
    prefix.forEach((x) => replay.next(x));
    expect(c.peek(60123)).toBe(replay.peek(60123));
    expect(c.next(60200)).toBe(replay.next(60200));
  });
});

describe("Heikin-Ashi", () => {
  it("matches the definition", () => {
    const bars: Bar[] = closes.slice(1, 200).map((c, i) => {
      const o = closes[i] as number;
      return { t: i, o, h: Math.max(o, c) + 5, l: Math.min(o, c) - 5, c, v: 1, closed: true };
    });
    const ha = new HeikinAshi();
    let po = Number.NaN;
    let pc = Number.NaN;
    for (const b of bars) {
      const v = ha.next(b);
      const c = (b.o + b.h + b.l + b.c) / 4;
      const o = Number.isNaN(po) ? (b.o + b.c) / 2 : (po + pc) / 2;
      expect(v.c).toBeCloseTo(c, 9);
      expect(v.o).toBeCloseTo(o, 9);
      expect(v.h).toBe(Math.max(b.h, o, c));
      expect(v.l).toBe(Math.min(b.l, o, c));
      po = v.o;
      pc = v.c;
    }
  });
});
