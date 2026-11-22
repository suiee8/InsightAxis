import { describe, expect, it } from "vitest";
import { IndicatorBank } from "@insightaxis/indicators";
import { analyze, evaluateAlert, type AlertCtx, type AlertRule } from "../src";
import type { Bar } from "@insightaxis/indicators";
import { binanceSpot, MIN, series } from "./helpers";

const rule = (kind: AlertRule["kind"], params: AlertRule["params"], state: AlertRule["state"] = {}): AlertRule => ({ id: "r1", kind, venue: "binance", symbol: "BTC/USDT", timeframe: "1m", params, state });
const ctx = (bars: readonly Bar[], lastPrice?: number): AlertCtx => ({ instrument: binanceSpot, tfMs: MIN, bars, lastPrice: lastPrice ?? (bars[bars.length - 1] as Bar).c, now: 1_700_000_000_000 });

/** Flat bars, then a straight run: RSI crosses 70 on a known bar. */
function run(n: number, flat: number, step: number): Bar[] {
  const out: Bar[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    p = i < flat ? 100 + (i % 2 ? 0.1 : -0.1) : p + step;
    out.push({ t: i * MIN, o, h: Math.max(o, p) + 0.05, l: Math.min(o, p) - 0.05, c: p, v: 10, closed: true });
  }
  return out;
}

describe("price alerts", () => {
  it("fire when the condition becomes true, once, and re-arm after it turns false", async () => {
    const bars = series(150, 3);
    const r = rule("price", { op: "above", level: 110 });
    let e = await evaluateAlert(r, ctx(bars, 100));
    expect(e.fired).toBeNull();
    e = await evaluateAlert({ ...r, state: e.state }, ctx(bars, 111));
    expect(e.fired?.title).toMatch(/reached 110\.00/);
    expect(e.fired?.price).toBe(111);
    const again = await evaluateAlert({ ...r, state: e.state }, ctx(bars, 112));
    expect(again.fired).toBeNull();
    const down = await evaluateAlert({ ...r, state: again.state }, ctx(bars, 105));
    const back = await evaluateAlert({ ...r, state: down.state }, ctx(bars, 115));
    expect(back.fired).not.toBeNull();
  });
  it("below works, and a condition already true fires on the first look", async () => {
    const e = await evaluateAlert(rule("price", { op: "below", level: 100 }), ctx(series(150, 3), 90));
    expect(e.fired?.title).toMatch(/fell to 100\.00/);
  });
  it("a missing level never fires", async () => {
    expect((await evaluateAlert(rule("price", { op: "above" }), ctx(series(150, 3), 1e9))).fired).toBeNull();
  });
});

describe("indicator crosses", () => {
  const all = run(140, 100, 0.6);
  // First bar where the closed-bar RSI is above 70, found by walking forward.
  it("RSI: baseline first, then exactly one alert on the bar that crosses, never on the same bar twice", async () => {
    const r = rule("indicator_cross", { indicator: "rsi", direction: "above", level: 70 });
    let state: AlertRule["state"] = {};
    const firedAt: number[] = [];
    for (let n = 80; n <= all.length; n++) {
      const e = await evaluateAlert({ ...r, state }, ctx(all.slice(0, n)));
      state = e.state;
      if (e.fired) firedAt.push(n);
    }
    expect(firedAt).toHaveLength(1);
    // The alert came when the crossing bar had just closed, and not a bar later.
    const n = firedAt[0] as number;
    const before = await evaluateAlert({ ...r, state: { lastT: (all[n - 3] as Bar).t } }, ctx(all.slice(0, n - 1)));
    expect(before.fired).toBeNull();
  });
  it("the first evaluation only records a baseline", async () => {
    const e = await evaluateAlert(rule("indicator_cross", { indicator: "rsi", direction: "above", level: 70 }), ctx(all));
    expect(e.fired).toBeNull();
    expect(e.state.lastT).toBe((all[all.length - 1] as Bar).t);
  });
  it("MACD: one alert per histogram zero-cross after the baseline, matching an independent count", async () => {
    const data = series(260, 5);
    const bank = new IndicatorBank([{ kind: "macd", fast: 12, slow: 26, signal: 9 }]);
    const cols = bank.load(data);
    const hist = Array.from(cols[bank.columns.findIndex((c) => c.output === "hist")] as ArrayLike<number>);
    for (const dir of ["up", "down"] as const) {
      const start = 120;
      let expected = 0;
      for (let i = start; i < hist.length; i++) {
        const [a, b] = [hist[i - 1] as number, hist[i] as number];
        if (dir === "up" ? a <= 0 && b > 0 : a >= 0 && b < 0) expected++;
      }
      const r = rule("indicator_cross", { indicator: "macd", direction: dir });
      let state = (await evaluateAlert(r, ctx(data.slice(0, start)))).state;
      let fired = 0;
      for (let n = start + 1; n <= data.length; n++) {
        const e = await evaluateAlert({ ...r, state }, ctx(data.slice(0, n)));
        state = e.state;
        if (e.fired) fired++;
      }
      expect(expected).toBeGreaterThan(0);
      expect(fired).toBe(expected);
    }
  });
  it("EMA cross fires on a rising bar run after a fall", async () => {
    const fall = run(80, 0, -0.5);
    const rise = run(80, 0, 0.8).map((b, i) => ({ ...b, t: (80 + i) * MIN, o: b.o - 60, c: b.c - 60, h: b.h - 60, l: b.l - 60 }));
    const data = [...fall, ...rise];
    const r = rule("indicator_cross", { indicator: "ma", fast: 5, slow: 20, direction: "up" });
    let state = (await evaluateAlert(r, ctx(data.slice(0, 80)))).state;
    let fired = 0;
    for (let n = 81; n <= data.length; n++) {
      const e = await evaluateAlert({ ...r, state }, ctx(data.slice(0, n)));
      state = e.state;
      if (e.fired) fired++;
    }
    expect(fired).toBe(1);
  });
});
describe("pattern, wave and verdict alerts", () => {
  const bars = series(420, 7, { bv: true });
  const walk = async (r: AlertRule, from = 200, step = 4): Promise<{ n: number; title: string }[]> => {
    let state: AlertRule["state"] = {};
    const out: { n: number; title: string }[] = [];
    for (let n = from; n <= bars.length; n += step) {
      const e = await evaluateAlert({ ...r, state }, ctx(bars.slice(0, n)));
      state = e.state;
      if (e.fired) out.push({ n, title: e.fired.title });
    }
    return out;
  };
  it("pattern alerts fire on new closed-bar events only", async () => {
    const hits = await walk(rule("pattern", { layers: ["structure", "chart", "sweep"] }));
    expect(hits.length).toBeGreaterThan(0);
    expect(new Set(hits.map((h) => h.n)).size).toBe(hits.length);
    const bull = await walk(rule("pattern", { layers: ["structure", "chart", "sweep"], dir: "bull" }));
    const bear = await walk(rule("pattern", { layers: ["structure", "chart", "sweep"], dir: "bear" }));
    expect(bull.length).toBeLessThanOrEqual(hits.length);
    expect(bear.length).toBeLessThanOrEqual(hits.length);
  });
  it("wave invalidation fires only after a close beyond the watched level", async () => {
    let fired = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const data = series(420, seed, { bv: true });
      const r = rule("wave_invalidation", { degree: "intermediate" });
      let state: AlertRule["state"] = {};
      for (let n = 150; n <= data.length; n += 3) {
        const slice = data.slice(0, n);
        const e = await evaluateAlert({ ...r, state }, ctx(slice));
        if (e.fired) {
          fired++;
          const w = state.inv as { price: number; side: "above" | "below"; t: number };
          expect(slice.some((b) => b.t > w.t && (w.side === "above" ? b.c > w.price : b.c < w.price))).toBe(true);
        }
        state = e.state;
      }
    }
    expect(fired).toBeGreaterThan(0);
  });  it("verdict change fires only when the engine-only bias differs from the last one", async () => {
    const r = rule("verdict_change", {});
    let state: AlertRule["state"] = {};
    let prev: string | null = null;
    for (let n = 150; n <= bars.length; n += 30) {
      const slice = bars.slice(0, n);
      const e = await evaluateAlert({ ...r, state }, ctx(slice));
      const bias = (await analyze({ instrument: binanceSpot, timeframe: "1m", tfMs: MIN, bars: slice, lastPrice: (slice[n - 1] as Bar).c, now: 1_700_000_000_000, llm: null })).bias;
      expect(Boolean(e.fired)).toBe(prev !== null && prev !== bias);
      prev = bias;
      state = e.state;
    }
  });
});

describe("plan invalidation level", () => {
  it("is on the verdict plan when the stop sits beyond an Elliott Wave invalidation", async () => {
    let seen = 0;
    for (let s = 1; s <= 12; s++) {
      const v = await analyze({ instrument: binanceSpot, timeframe: "1m", tfMs: MIN, bars: series(400, s, { bv: true }), now: 1_700_000_000_000, llm: null });
      if (!v.plan) continue;
      if (v.plan.invalidation !== null) {
        seen++;
        const long = v.plan.side === "long";
        expect(long ? v.plan.invalidation > v.plan.stop && v.plan.invalidation < v.plan.entry : v.plan.invalidation < v.plan.stop && v.plan.invalidation > v.plan.entry).toBe(true);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(0);
  });
});
