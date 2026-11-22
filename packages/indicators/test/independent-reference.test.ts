// Independent reference tests for HMA, ALMA, ZLEMA, Supertrend, Keltner, session VWAP and RSI divergence.
//
// Three kinds of reference, none of them written by the code under test:
//   1. TA-Lib 0.8.3 (C library; it has ALMA, HMA, ZLEMA, SUPERTREND, KC and VWAP). Fixture:
//      fixtures/reference-talib.json, made by fixtures/gen_reference_fixture.py.
//   2. The `technicalindicators` npm package (MIT), either directly (Keltner, VWAP) or as the building
//      block (WMA, EMA) of a definition stated in the indicator's own literature (HMA, ZLEMA).
//   3. Hand-computed fixtures: small series whose expected values are worked out in the comments.
//
// Tolerances are relative to max(1, |expected|). Where one is not 1e-9 the reason is stated at the test.
import { readFileSync } from "node:fs";
import { EMA, KeltnerChannels, VWAP, WMA } from "technicalindicators";
import { describe, expect, it } from "vitest";
import { Alma, Hma, Keltner, Rsi, RsiDivergence, Supertrend, Vwap, Zlema, type Bar } from "../src";

type Series = (number | null)[];
interface Fixture {
  talib_version: string;
  t: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
  [key: string]: unknown;
}
const fx = JSON.parse(readFileSync(new URL("./fixtures/reference-talib.json", import.meta.url), "utf-8")) as Fixture;
const ser = (k: string): Series => fx[k] as Series;
const bars: Bar[] = fx.close.map((c, i) => ({
  t: fx.t[i] as number,
  o: fx.open[i] as number,
  h: fx.high[i] as number,
  l: fx.low[i] as number,
  c,
  v: fx.volume[i] as number,
  closed: true,
}));
const N = bars.length;
const rel = (got: number, exp: number): number => Math.abs(got - exp) / Math.max(1, Math.abs(exp));

/** Every slot where the reference has a value must match; returns how many were compared. */
function compare(name: string, got: Series, exp: Series, tol: number, from = 0): number {
  expect(got.length).toBe(exp.length);
  let n = 0;
  exp.forEach((e, i) => {
    if (e === null || i < from) return;
    const g = got[i];
    expect(g, `${name}[${i}] missing (reference has ${e})`).not.toBeNull();
    expect(rel(g as number, e), `${name}[${i}] got ${g} expected ${e}`).toBeLessThanOrEqual(tol);
    n++;
  });
  return n;
}
const firstIndex = (s: Series): number => s.findIndex((v) => v !== null);
const pad = (xs: number[], total: number): Series => [...Array<null>(total - xs.length).fill(null), ...xs];
const run = <T>(f: (b: Bar) => T): T[] => bars.map(f);

// ---- TA-Lib -------------------------------------------------------------------------------------------

describe(`TA-Lib ${fx.talib_version} reference (3000 bars)`, () => {
  it("ALMA matches TA-Lib, which floors the peak: m = floor(offset * (N - 1))", () => {
    // 1e-10: the same weights summed in a different order.
    for (const [key, n, off, sig] of [
      ["ALMA_9_6_0.85", 9, 0.85, 6],
      ["ALMA_21_4_0.7", 21, 0.7, 4],
      ["ALMA_10_6_0.85", 10, 0.85, 6],
    ] as const) {
      const a = new Alma(n, off, sig);
      const got = run((b) => a.next(b.c));
      expect(compare(key, got, ser(key), 1e-10)).toBeGreaterThan(2900);
      expect(firstIndex(got), `${key} warm-up`).toBe(firstIndex(ser(key)));
    }
  });

  it("HMA matches TA-Lib (Integer(n/2) and Integer(sqrt(n)) truncation)", () => {
    for (const n of [9, 21, 50]) {
      const h = new Hma(n);
      const got = run((b) => h.next(b.c));
      expect(compare(`HMA${n}`, got, ser(`HMA_${n}`), 1e-10)).toBeGreaterThan(2900);
      expect(firstIndex(got), `HMA${n} warm-up`).toBe(firstIndex(ser(`HMA_${n}`)));
    }
  });

  it("ZLEMA matches TA-Lib (lag = Integer((n-1)/2), EMA seeded with the SMA of the first n de-lagged values)", () => {
    for (const n of [5, 21, 50]) {
      const z = new Zlema(n);
      const got = run((b) => z.next(b.c));
      expect(compare(`ZLEMA${n}`, got, ser(`ZLEMA_${n}`), 1e-9)).toBeGreaterThan(2900);
      expect(firstIndex(got), `ZLEMA${n} warm-up`).toBe(firstIndex(ser(`ZLEMA_${n}`)));
    }
  });

  it("Supertrend matches TA-Lib's line and trend on every bar, including both flips and the seed", () => {
    for (const [key, n, m] of [
      ["SUPERTREND_10_3", 10, 3],
      ["SUPERTREND_7_2", 7, 2],
    ] as const) {
      const fix = fx[key] as { line: Series; trend: number[] };
      const s = new Supertrend(n, m);
      const out = run((b) => s.next(b));
      const line: Series = out.map((v) => (v ? (v.dir === 1 ? v.up : v.down) : null));
      expect(compare(key, line, fix.line, 1e-9)).toBeGreaterThan(2900);
      expect(firstIndex(line), `${key} warm-up`).toBe(firstIndex(fix.line));
      // Direction: +1 up, -1 down, same sign convention as TA-Lib (TradingView's is the opposite).
      fix.line.forEach((e, i) => {
        if (e !== null) expect(out[i]?.dir, `${key}.dir[${i}]`).toBe(fix.trend[i]);
      });
      const flips = fix.trend.slice(1).filter((x, i) => x !== fix.trend[i] && fix.line[i + 1] !== null).length;
      expect(flips, `${key}: the data must contain trend changes`).toBeGreaterThan(10);
    }
  });

  it("Keltner band width equals TA-Lib KC's (nbdev x Wilder ATR); the centre line is the close EMA", () => {
    // TA-Lib's KC centres on the EMA of the typical price; ours (like TradingView's default and
    // technicalindicators) centres on the EMA of the close. The band is the same in both forms,
    // so this test compares the band, and the next describe block compares the whole channel
    // against technicalindicators. The difference is documented in docs/phases/phase-3.md.
    // TA-Lib's KC seeds its ATR at its own first output (bar 19) instead of continuing the ATR(10) that
    // started at bar 10, so the two differ early (1.9% at bar 19) and converge at (1 - 1/10)^k.
    // From bar 250 the difference is below 1e-9 (0.9^231 is about 3e-11).
    const kc = fx.KC_20_10_2 as { upper: Series; middle: Series; lower: Series };
    const k = new Keltner(20, 10, 2);
    const out = run((b) => k.next(b));
    const width = (u: Series): Series => u.map((x, i) => (x === null || kc.middle[i] === null ? null : x - (kc.middle[i] as number)));
    const upper = width(kc.upper);
    const gotUpper: Series = out.map((v) => (v ? v.upper - v.mid : null));
    const gotLower: Series = out.map((v) => (v ? v.mid - v.lower : null));
    expect(compare("Keltner.upperWidth", gotUpper, upper, 1e-9, 250)).toBeGreaterThan(2700);
    expect(compare("Keltner.lowerWidth", gotLower, upper, 1e-9, 250)).toBeGreaterThan(2700);
    expect(firstIndex(gotUpper)).toBe(firstIndex(upper));
  });

  it("session VWAP equals TA-Lib VWAP run on each UTC day separately (its documented way to get a session VWAP)", () => {
    const v = new Vwap({ kind: "session" });
    const got = run((b) => v.next(b));
    expect(compare("VWAP", got, ser("VWAP_SESSION"), 1e-10)).toBe(N);
    const days = new Set(bars.map((b) => Math.floor(b.t / 86_400_000)));
    expect(days.size).toBeGreaterThanOrEqual(10); // the fixture crosses 10+ session boundaries
  });
});

// ---- technicalindicators ----------------------------------------------------------------------------

const H = fx.high;
const L = fx.low;
const C = fx.close;
const V = fx.volume;

describe("technicalindicators (npm) reference", () => {
  it("Keltner channel (EMA of close +/- multiplier x Wilder ATR) after the seed has washed out", () => {
    // technicalindicators' ATR counts the first bar's high-low as a true range; ours (like TA-Lib)
    // starts at the second bar. Wilder smoothing forgets the difference at (1 - 1/10)^k and the
    // EMA(20) seed at (1 - 2/21)^k, so from bar 300 on they agree to 1e-9 (0.9^290 is about 5e-14).
    const ref = KeltnerChannels.calculate({ maPeriod: 20, atrPeriod: 10, useSMA: false, multiplier: 2, high: H, low: L, close: C });
    const k = new Keltner(20, 10, 2);
    const out = run((b) => k.next(b));
    const off = N - ref.length;
    expect(off).toBeGreaterThanOrEqual(0);
    let compared = 0;
    ref.forEach((r, j) => {
      const i = j + off;
      if (i < 300) return;
      const o = out[i];
      expect(o, `Keltner[${i}]`).not.toBeNull();
      expect(rel(o!.mid, r.middle), `mid[${i}]`).toBeLessThanOrEqual(1e-9);
      expect(rel(o!.upper, r.upper), `upper[${i}]`).toBeLessThanOrEqual(1e-9);
      expect(rel(o!.lower, r.lower), `lower[${i}]`).toBeLessThanOrEqual(1e-9);
      compared++;
    });
    expect(compared).toBeGreaterThan(2600);
  });

  it("HMA = WMA(2 x WMA(x, n/2) - WMA(x, n), sqrt(n)) built from the library's WMA", () => {
    for (const n of [9, 21, 50]) {
      const half = pad(WMA.calculate({ period: Math.floor(n / 2), values: C }), N);
      const full = pad(WMA.calculate({ period: n, values: C }), N);
      const raw: number[] = [];
      half.forEach((a, i) => {
        if (a !== null && full[i] !== null) raw.push(2 * a - (full[i] as number));
      });
      const ref = pad(WMA.calculate({ period: Math.floor(Math.sqrt(n)), values: raw }), N);
      const h = new Hma(n);
      expect(compare(`HMA${n}`, run((b) => h.next(b.c)), ref, 1e-10)).toBeGreaterThan(2900);
    }
  });

  it("ZLEMA = EMA(2 x close - close[lag], n) built from the library's EMA", () => {
    for (const n of [5, 21, 50]) {
      const lag = Math.floor((n - 1) / 2);
      const d = C.slice(lag).map((c, i) => 2 * c - (C[i] as number));
      const ref = pad(EMA.calculate({ period: n, values: d }), N - lag);
      const z = new Zlema(n);
      const got = run((b) => z.next(b.c)).slice(lag);
      expect(compare(`ZLEMA${n}`, got, ref, 1e-9)).toBeGreaterThan(2900);
    }
  });

  it("VWAP per UTC day equals the library's cumulative VWAP run on each day", () => {
    const day = (i: number): number => Math.floor((fx.t[i] as number) / 86_400_000);
    const ref: Series = Array<null>(N).fill(null);
    for (let a = 0; a < N; ) {
      let b = a;
      while (b < N && day(b) === day(a)) b++;
      const r = VWAP.calculate({ high: H.slice(a, b), low: L.slice(a, b), close: C.slice(a, b), volume: V.slice(a, b) });
      r.forEach((x, j) => (ref[a + j] = x));
      a = b;
    }
    const v = new Vwap({ kind: "session" });
    expect(compare("VWAP", run((b) => v.next(b)), ref, 1e-10)).toBe(N);
  });
});

// ---- hand-computed fixtures -----------------------------------------------------------------------------

const mk = (c: number[], half = 1, t0 = 0, step = 60_000): Bar[] => c.map((x, i) => ({ t: t0 + i * step, o: x, h: x + half, l: x - half, c: x, v: 1, closed: true }));

describe("hand-computed fixtures", () => {
  it("HMA(4): half = 2, sqrt = 2, closes 1, 2, 4, 8, 16, 32", () => {
    // WMA2[i] = (c[i-1] + 2 c[i]) / 3, WMA4[i] = (c[i-3] + 2 c[i-2] + 3 c[i-1] + 4 c[i]) / 10.
    // i=3: WMA2 = (4 + 16)/3 = 20/3, WMA4 = (1 + 4 + 12 + 32)/10 = 49/10  -> raw3 = 40/3 - 49/10 = 253/30
    // i=4: WMA2 = (8 + 32)/3 = 40/3, WMA4 = (2 + 8 + 24 + 64)/10 = 98/10  -> raw4 = 80/3 - 98/10 = 506/30
    // i=5: WMA2 = (16 + 64)/3 = 80/3, WMA4 = (4 + 16 + 48 + 128)/10 = 196/10 -> raw5 = 160/3 - 196/10 = 1012/30
    // HMA = WMA2(raw): i=4: (raw3 + 2 raw4)/3 = (253 + 1012)/90 = 1265/90; i=5: (raw4 + 2 raw5)/3 = (506 + 2024)/90 = 2530/90.
    const h = new Hma(4);
    const out = [1, 2, 4, 8, 16, 32].map((x) => h.next(x));
    expect(out.slice(0, 4)).toEqual([null, null, null, null]);
    expect(Math.abs((out[4] as number) - 1265 / 90)).toBeLessThan(1e-12);
    expect(Math.abs((out[5] as number) - 2530 / 90)).toBeLessThan(1e-12);
  });

  it("ALMA(3, offset 0.5, sigma 6) and ALMA(4, offset 0.5, sigma 4): the peak is floored", () => {
    // N=3: m = floor(0.5 * 2) = 1, s = 3/6 = 0.5, w_j = exp(-(j-1)^2 / (2 * 0.25)) = exp(-2 (j-1)^2): [e^-2, 1, e^-2].
    // closes 10, 12, 18 -> (12 + 28 e^-2) / (1 + 2 e^-2).
    const e2 = Math.exp(-2);
    const a3 = new Alma(3, 0.5, 6);
    expect([10, 12, 18].map((x) => a3.next(x)).map((v, i) => (i < 2 ? v : Math.abs((v as number) - (12 + 28 * e2) / (1 + 2 * e2)) < 1e-12))).toEqual([null, null, true]);
    // N=4: m = floor(0.5 * 3) = floor(1.5) = 1 (NOT 1.5), s = 4/4 = 1, w_j = exp(-(j-1)^2 / 2): [e^-.5, 1, e^-.5, e^-2].
    // closes 1, 2, 3, 4 -> (e^-.5 + 2 + 3 e^-.5 + 4 e^-2) / (1 + 2 e^-.5 + e^-2).
    // With an unfloored m = 1.5 the weights would be symmetric and the result exactly 2.5.
    const eh = Math.exp(-0.5);
    const want = (4 * eh + 2 + 4 * e2) / (1 + 2 * eh + e2);
    const a4 = new Alma(4, 0.5, 4);
    const v = [1, 2, 3, 4].map((x) => a4.next(x));
    expect(Math.abs((v[3] as number) - want)).toBeLessThan(1e-12);
    expect(Math.abs((v[3] as number) - 2.5)).toBeGreaterThan(0.1);
  });

  it("ZLEMA(3): lag 1, closes 10, 11, 13, 12, 16", () => {
    // d[i] = 2 c[i] - c[i-1]: d1 = 12, d2 = 15, d3 = 11, d4 = 20. EMA(3): alpha 1/2, seeded with the SMA of d1..d3.
    // i=3: (12 + 15 + 11)/3 = 38/3; i=4: (20 + 38/3)/2 = 49/3.
    const z = new Zlema(3);
    const out = [10, 11, 13, 12, 16].map((x) => z.next(x));
    expect(out.slice(0, 3)).toEqual([null, null, null]);
    expect(Math.abs((out[3] as number) - 38 / 3)).toBeLessThan(1e-12);
    expect(Math.abs((out[4] as number) - 49 / 3)).toBeLessThan(1e-12);
  });

  it("Supertrend(2, 1): constant true range 2, two flips, carried bands", () => {
    // Each bar: h = c + 1, l = c - 1, closes move by at most 1, so TR = 2 on every bar and ATR(2) = 2 from index 2.
    // Median = c, so BasicUpper = c + 2, BasicLower = c - 2. Rules (TA-Lib form): Upper = BasicUpper if it fell or
    // the previous close was above the previous Upper, else the previous Upper; Lower mirrored; the trend flips
    // when the close crosses the band it is riding (strictly). Seed: up, bands unclamped.
    //  i  close  BU   BL   Upper Lower  trend  line
    //  2  102   104  100   104   100    up    100
    //  3  103   105  101   104   101    up    101   (Lower rises; Upper kept: 105 is not lower and 102 is not above 104)
    //  4  102   104  100   104   101    up    101
    //  5  101   103   99   103   101    up    101   (close 101 is not below Lower 101)
    //  6  100   102   98   102   101   down   102   (100 < 101: flip, line is now Upper)
    //  7   99   101   97   101    97   down   101   (previous close 100 < previous Lower 101 releases Lower to 97)
    //  8  100   102   98   101    98   down   101
    //  9  101   103   99   101    99   down   101   (close 101 is not above Upper 101)
    // 10  102   104  100   101   100     up   100   (102 > 101: flip, line is Lower)
    // 11  103   105  101   105   101     up   101   (previous close 102 > previous Upper 101 releases Upper to 105)
    const closes = [100, 101, 102, 103, 102, 101, 100, 99, 100, 101, 102, 103];
    const s = new Supertrend(2, 1);
    const out = mk(closes).map((b) => s.next(b));
    expect(out[0]).toBeNull();
    expect(out[1]).toBeNull();
    const line = out.map((v) => (v ? (v.dir === 1 ? v.up : v.down) : null)).slice(2);
    const dir = out.map((v) => v?.dir ?? null).slice(2);
    expect(line).toEqual([100, 101, 101, 101, 102, 101, 101, 101, 100, 101]);
    expect(dir).toEqual([1, 1, 1, 1, -1, -1, -1, -1, 1, 1]);
  });

  it("Keltner(3, 2, 2): constant ATR 2 and a hand-run EMA", () => {
    // ATR(2) = 2 from index 2 (see above). EMA(3) of closes 100, 101, 102 is seeded with their mean 101 at index 2,
    // then alpha = 1/2: i=3: (103 + 101)/2 = 102; i=4: (102 + 102)/2 = 102; i=5: (101 + 102)/2 = 101.5.
    // Bands are mid +/- 2 x 2 = mid +/- 4.
    const k = new Keltner(3, 2, 2);
    const out = mk([100, 101, 102, 103, 102, 101]).map((b) => k.next(b));
    expect(out[0]).toBeNull();
    expect(out[1]).toBeNull();
    const mids = [101, 102, 102, 101.5];
    out.slice(2).forEach((v, i) => {
      expect(v?.mid).toBeCloseTo(mids[i] as number, 12);
      expect(v?.upper).toBeCloseTo((mids[i] as number) + 4, 12);
      expect(v?.lower).toBeCloseTo((mids[i] as number) - 4, 12);
    });
  });

  it("session VWAP resets at 00:00 UTC", () => {
    // Typical price (h + l + c)/3 and volume:  bar0 10 x1, bar1 12 x3 (before midnight); bar2 20 x2, bar3 27 x1 (after).
    // Session 1: 10, (10 + 36)/4 = 11.5. Session 2: 20, (40 + 27)/3 = 67/3.
    const DAY = 86_400_000;
    const b = (t: number, h: number, l: number, c: number, v: number): Bar => ({ t, o: c, h, l, c, v, closed: true });
    const v = new Vwap({ kind: "session" });
    const out = [b(DAY - 120_000, 12, 8, 10, 1), b(DAY - 60_000, 15, 9, 12, 3), b(DAY, 21, 19, 20, 2), b(DAY + 60_000, 30, 24, 27, 1)].map((x) => v.next(x));
    expect(out[0]).toBeCloseTo(10, 12);
    expect(out[1]).toBeCloseTo(11.5, 12);
    expect(out[2]).toBeCloseTo(20, 12);
    expect(out[3]).toBeCloseTo(67 / 3, 12);
  });
});

describe("RSI divergence hand-computed fixtures (RSI 2, pivots 1 left / 1 right, max 10 bars)", () => {
  // Bars: h = c + 1, l = c - 1. Wilder RSI(2) worked by hand (avg' = (avg x 1 + x) / 2; seed = mean of the first 2 changes).
  //
  // Series A closes 20, 14, 8, 10, 12, 11, 9, 7.5, 10.5 (changes -6, -6, +2, +2, -1, -2, -1.5, +3)
  //   i=2 gain 0 / loss 6 -> RSI 0;  i=3 1 / 3 -> 25;  i=4 1.5 / 1.5 -> 50;  i=5 0.75 / 1.25 -> 37.5;
  //   i=6 0.375 / 1.625 -> 18.75;  i=7 0.1875 / 1.5625 -> 10.714286;  i=8 1.59375 / 0.78125 -> 67.105263.
  // Pivot lows (strictly below the bar before, not above the bar after): bar 2 (low 7, RSI 0) and bar 7 (low 6.5, RSI 10.71).
  // Lower low with a higher RSI = regular bullish divergence, known when bar 8 closes (pivotBack 1). No other pivot pairs.
  const A = [20, 14, 8, 10, 12, 11, 9, 7.5, 10.5];
  const rsiA = [null, null, 0, 25, 50, 37.5, 18.75, 100 * 0.1875 / 1.75, (100 * 1.59375) / 2.375];

  it("the hand-computed RSI values themselves agree with the streaming RSI", () => {
    const r = new Rsi(2);
    A.forEach((x, i) => {
      const v = r.next(x);
      const e = rsiA[i];
      if (e === null) expect(v).toBeNull();
      else expect(Math.abs((v as number) - (e as number))).toBeLessThan(1e-10);
    });
  });

  it("bullish: lower low, higher RSI -> +1 at bar 8 only", () => {
    const d = new RsiDivergence(2, 1, 1, 10);
    const out = mk(A).map((b) => d.next(b));
    expect(out.map((v) => v.signal)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(out[8]?.pivotBack).toBe(1);
  });

  it("bearish: the mirror image (close' = 30 - close) gives -1 at bar 8 only", () => {
    // RSI' = 100 - RSI, so the pivot highs at bars 2 and 7 have RSI 100 and 89.29: higher high, lower RSI.
    const d = new RsiDivergence(2, 1, 1, 10);
    const out = mk(A.map((x) => 30 - x)).map((b) => d.next(b));
    expect(out.map((v) => v.signal)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, -1]);
  });

  it("no signal when price makes a lower low and RSI also makes a lower low (Series B)", () => {
    // closes 10, 14, 8, 10, 12, 11, 9, 7.5, 10.5: RSI at the first pivot low (bar 2) = 40 (gain 2, loss 3),
    // at the second (bar 7) = 100 x 0.25 / (0.25 + 1.46875) = 14.5: the RSI confirms the lower low.
    const d = new RsiDivergence(2, 1, 1, 10);
    const out = mk([10, 14, 8, 10, 12, 11, 9, 7.5, 10.5]).map((b) => d.next(b));
    expect(out.map((v) => v.signal)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("no signal when the pivots are further apart than maxBars (they are 5 bars apart)", () => {
    const d = new RsiDivergence(2, 1, 1, 4);
    expect(mk(A).map((b) => d.next(b).signal)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const d5 = new RsiDivergence(2, 1, 1, 5);
    expect(mk(A).map((b) => d5.next(b).signal).at(-1)).toBe(1);
  });

  it("no signal when the second low is not lower (equal lows are not a divergence)", () => {
    // Same as A but the last dip stops at the first low: closes ... 9, 8, 10.5 -> low 7 again.
    const d = new RsiDivergence(2, 1, 1, 10);
    const out = mk([20, 14, 8, 10, 12, 11, 9, 8, 10.5]).map((b) => d.next(b));
    expect(out.map((v) => v.signal)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
