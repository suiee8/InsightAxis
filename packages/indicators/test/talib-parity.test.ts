import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Ema, Macd, Rsi, Wma } from "../src";

interface Fixture {
  talib_version: string;
  close: number[];
  WMA_10: (number | null)[];
  WMA_21: (number | null)[];
  EMA_20: (number | null)[];
  RSI_14: (number | null)[];
  MACD_12_26_9: { macd: (number | null)[]; signal: (number | null)[]; hist: (number | null)[] };
}

const fx = JSON.parse(
  readFileSync(new URL("./fixtures/talib-parity.json", import.meta.url), "utf-8"),
) as Fixture;

const TOL = 1e-6;

/** TA-Lib leaves warm-up slots as NaN; compare every slot where TA-Lib has a value. */
function compare(name: string, got: (number | null)[], exp: (number | null)[]): number {
  let compared = 0;
  exp.forEach((e, i) => {
    if (e === null) return;
    const g = got[i];
    expect(g, `${name}[${i}] missing`).not.toBeNull();
    const err = Math.abs((g as number) - e) / Math.max(1, Math.abs(e));
    expect(err, `${name}[${i}] got ${g} expected ${e}`).toBeLessThanOrEqual(TOL);
    compared++;
  });
  return compared;
}

describe(`TA-Lib parity (fixture from TA-Lib ${fx.talib_version}, tol ${TOL})`, () => {
  it("WMA 10 / 21", () => {
    for (const [n, exp] of [
      [10, fx.WMA_10],
      [21, fx.WMA_21],
    ] as const) {
      const w = new Wma(n);
      expect(compare(`WMA${n}`, fx.close.map((x) => w.next(x)), exp)).toBeGreaterThan(2900);
    }
  });

  it("EMA 20", () => {
    const e = new Ema(20);
    expect(compare("EMA20", fx.close.map((x) => e.next(x)), fx.EMA_20)).toBeGreaterThan(2900);
  });

  it("RSI 14 (fixture includes flat runs)", () => {
    const r = new Rsi(14);
    expect(compare("RSI14", fx.close.map((x) => r.next(x)), fx.RSI_14)).toBeGreaterThan(2900);
  });

  it("MACD 12/26/9 (TA-Lib alignment)", () => {
    const m = new Macd(12, 26, 9);
    const out = fx.close.map((x) => m.next(x));
    compare("MACD", out.map((v) => v?.macd ?? null), fx.MACD_12_26_9.macd);
    compare("MACD.signal", out.map((v) => v?.signal ?? null), fx.MACD_12_26_9.signal);
    expect(compare("MACD.hist", out.map((v) => v?.hist ?? null), fx.MACD_12_26_9.hist)).toBeGreaterThan(2900);
  });
});
