import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Adx, Atr, Bollinger, Ema, Kama, Macd, Obv, Rsi, Sma, T3, Wma, type Bar } from "../src";

type Series = (number | null)[];

interface Fixture {
  talib_version: string;
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
  [key: string]: unknown;
}

const fx = JSON.parse(readFileSync(new URL("./fixtures/talib-parity.json", import.meta.url), "utf-8")) as Fixture;
const series = (k: string): Series => fx[k] as Series;
const nested = (k: string): Record<string, Series> => fx[k] as Record<string, Series>;

const bars: Bar[] = fx.close.map((c, i) => ({
  t: i * 60_000,
  o: fx.open[i] as number,
  h: fx.high[i] as number,
  l: fx.low[i] as number,
  c,
  v: fx.volume[i] as number,
  closed: true,
}));

const TOL = 1e-6;

/** Compare every slot where TA-Lib has a value (relative error vs max(1, |expected|)). Returns how many were compared. */
function compare(name: string, got: Series, exp: Series, minCompared = 2000): number {
  let compared = 0;
  exp.forEach((e, i) => {
    if (e === null) return;
    const g = got[i];
    expect(g, `${name}[${i}] missing (TA-Lib has ${e})`).not.toBeNull();
    const err = Math.abs((g as number) - e) / Math.max(1, Math.abs(e));
    expect(err, `${name}[${i}] got ${g} expected ${e}`).toBeLessThanOrEqual(TOL);
    compared++;
  });
  expect(compared, `${name}: too few slots compared`).toBeGreaterThan(minCompared);
  return compared;
}

/** TA-Lib's first valid index: streaming must not produce a value earlier either. */
function sameWarmup(name: string, got: Series, exp: Series): void {
  const first = (s: Series): number => s.findIndex((v) => v !== null);
  expect(first(got), `${name}: first value index`).toBe(first(exp));
}

function check(name: string, got: Series, expKey: string): void {
  const exp = series(expKey);
  compare(name, got, exp);
  sameWarmup(name, got, exp);
}

const run = <T>(f: (b: Bar) => T | null): (T | null)[] => bars.map(f);

describe(`TA-Lib parity (fixture from TA-Lib ${fx.talib_version}, 3000 bars, tolerance ${TOL})`, () => {
  it("SMA 20, WMA 10/21, EMA 20", () => {
    const sma = new Sma(20);
    check("SMA20", run((b) => sma.next(b.c)), "SMA_20");
    for (const n of [10, 21]) {
      const w = new Wma(n);
      check(`WMA${n}`, run((b) => w.next(b.c)), `WMA_${n}`);
    }
    const e = new Ema(20);
    check("EMA20", run((b) => e.next(b.c)), "EMA_20");
  });

  it("KAMA 10 and 30", () => {
    for (const n of [10, 30]) {
      const k = new Kama(n);
      check(`KAMA${n}`, run((b) => k.next(b.c)), `KAMA_${n}`);
    }
  });

  it("T3 (5, 0.7) and (10, 0.5)", () => {
    for (const [p, v, key] of [
      [5, 0.7, "T3_5_0.7"],
      [10, 0.5, "T3_10_0.5"],
    ] as const) {
      const t = new T3(p, v);
      check(`T3(${p},${v})`, run((b) => t.next(b.c)), key);
    }
  });

  it("RSI 14 (fixture includes flat runs)", () => {
    const r = new Rsi(14);
    check("RSI14", run((b) => r.next(b.c)), "RSI_14");
  });

  it("MACD 12/26/9 (TA-Lib alignment)", () => {
    const m = new Macd(12, 26, 9);
    const out = run((b) => m.next(b.c));
    const exp = nested("MACD_12_26_9");
    compare("MACD", out.map((v) => v?.macd ?? null), exp.macd as Series);
    compare("MACD.signal", out.map((v) => v?.signal ?? null), exp.signal as Series);
    compare("MACD.hist", out.map((v) => v?.hist ?? null), exp.hist as Series);
  });

  it("ATR 14 and 10", () => {
    for (const n of [14, 10]) {
      const a = new Atr(n);
      check(`ATR${n}`, run((b) => a.next(b)), `ATR_${n}`);
    }
  });

  it("Bollinger bands 20, 2 (population deviation)", () => {
    const bb = new Bollinger(20, 2);
    const out = run((b) => bb.next(b.c));
    const exp = nested("BBANDS_20_2");
    compare("BB.upper", out.map((v) => v?.upper ?? null), exp.upper as Series);
    compare("BB.mid", out.map((v) => v?.mid ?? null), exp.mid as Series);
    compare("BB.lower", out.map((v) => v?.lower ?? null), exp.lower as Series);
    sameWarmup("BB", out.map((v) => v?.mid ?? null), exp.mid as Series);
  });

  it("ADX, +DI, -DI (14 and 7)", () => {
    const a = new Adx(14);
    const out = run((b) => a.next(b));
    check("ADX14", out.map((v) => v?.adx ?? null), "ADX_14");
    check("+DI14", out.map((v) => (v ? v.plusDi : null)), "PLUS_DI_14");
    check("-DI14", out.map((v) => (v ? v.minusDi : null)), "MINUS_DI_14");
    const a7 = new Adx(7);
    check("ADX7", run((b) => a7.next(b)).map((v) => v?.adx ?? null), "ADX_7");
  });

  it("OBV (includes zero-volume bars)", () => {
    const o = new Obv();
    check("OBV", run((b) => o.next(b)), "OBV");
  });

  it("peek() of the next bar equals the TA-Lib value for the same bar", () => {
    // Evaluate the forming bar at every position and compare with TA-Lib at that index.
    const atr = new Atr(14);
    const bb = new Bollinger(20, 2);
    const adx = new Adx(14);
    const kama = new Kama(10);
    const t3 = new T3(5, 0.7);
    const expAtr = series("ATR_14");
    const expAdx = series("ADX_14");
    const expKama = series("KAMA_10");
    const expT3 = series("T3_5_0.7");
    const expMid = nested("BBANDS_20_2").mid as Series;
    bars.forEach((b, i) => {
      const peeks = {
        atr: atr.peek(b),
        mid: bb.peek(b.c)?.mid ?? null,
        adx: adx.peek(b)?.adx ?? null,
        kama: kama.peek(b.c),
        t3: t3.peek(b.c),
      };
      for (const [name, got, exp] of [
        ["atr", peeks.atr, expAtr[i]],
        ["bb.mid", peeks.mid, expMid[i]],
        ["adx", peeks.adx, expAdx[i]],
        ["kama", peeks.kama, expKama[i]],
        ["t3", peeks.t3, expT3[i]],
      ] as const) {
        if (exp === null || exp === undefined) {
          expect(got, `${name}[${i}] must be warming up`).toBeNull();
        } else {
          expect(Math.abs((got as number) - exp) / Math.max(1, Math.abs(exp)), `${name}[${i}]`).toBeLessThanOrEqual(TOL);
        }
      }
      atr.next(b);
      bb.next(b.c);
      adx.next(b);
      kama.next(b.c);
      t3.next(b.c);
    });
  });
});
