import { describe, expect, it } from "vitest";
import type { Bar } from "@insightaxis/indicators";
import { analyze, engineFingerprint, ENGINE_PARAMS, replayDecisions, resample } from "../src";
import { binanceSpot, MIN, series } from "./helpers";

const HOUR = 60 * MIN;
const hourly = (n: number, seed: number): Bar[] => series(n, seed, { bv: true }).map((b, i) => ({ ...b, t: 1_700_006_400_000 + i * HOUR }));

describe("resample", () => {
  it("builds complete buckets only, with correct OHLCV and taker split", () => {
    const bars = hourly(30, 3); // starts at 00:00 UTC on a 4h boundary
    const h4 = resample(bars, HOUR, 4 * HOUR);
    expect(h4).toHaveLength(7); // 30 hours: 7 complete 4h buckets, the 8th has only 2 hours
    const b0 = h4[0] as Bar;
    const src = bars.slice(0, 4);
    expect(b0).toEqual({
      t: bars[0]?.t,
      o: src[0]?.o,
      h: Math.max(...src.map((b) => b.h)),
      l: Math.min(...src.map((b) => b.l)),
      c: src[3]?.c,
      v: src.reduce((a, b) => a + b.v, 0),
      bv: src.reduce((a, b) => a + (b.bv ?? 0), 0),
      closed: true,
    });
  });

  it("drops a first bucket that began before the data and a bucket with any bar lacking a taker split loses the split", () => {
    const bars = hourly(12, 4).slice(2); // starts at 02:00: the first 4h bucket is incomplete
    const h4 = resample(bars, HOUR, 4 * HOUR);
    expect(h4[0]?.t).toBe((bars[2] as Bar).t);
    const mixed = hourly(8, 5).map((b, i) => (i === 1 ? { ...b, bv: undefined } : b));
    expect(resample(mixed as Bar[], HOUR, 4 * HOUR)[0]?.bv).toBeUndefined();
  });

  it("is prefix-consistent: a bucket is the same whether or not later bars exist", () => {
    const bars = hourly(200, 6);
    const full = resample(bars, HOUR, 4 * HOUR);
    const part = resample(bars.slice(0, 101), HOUR, 4 * HOUR);
    expect(full.slice(0, part.length)).toEqual(part);
  });
});

describe("replay decisions", () => {
  const bars = hourly(420, 7);
  const run = () => replayDecisions({ instrument: binanceSpot, timeframe: "1h", tfMs: HOUR, bars, step: 25 });

  it("is deterministic and starts once there are enough bars", async () => {
    const a = await run();
    const b = await run();
    expect(a).toEqual(b);
    expect(a[0]?.barT).toBe((bars[119] as Bar).t);
    expect(a.every((d) => d.createdAt === d.barT + HOUR)).toBe(true);
  });

  it("no lookahead: changing bars after a decision does not change it", async () => {
    const a = await run();
    const k = 300;
    const changed = bars.map((b, i) => (i > k ? { ...b, o: b.o * 1.3, h: b.h * 1.4, l: b.l * 1.2, c: b.c * 1.3 } : b));
    const b = await replayDecisions({ instrument: binanceSpot, timeframe: "1h", tfMs: HOUR, bars: changed, step: 25 });
    const cut = (bars[k] as Bar).t;
    const before = (x: typeof a) => x.filter((d) => d.barT <= cut);
    expect(before(b)).toEqual(before(a));
    expect(b).not.toEqual(a);
  });

  it("each decision equals a live engine-only verdict on the same bars", async () => {
    const a = await run();
    const d = a[5];
    expect(d).toBeDefined();
    const k = bars.findIndex((b) => b.t === d?.barT);
    const prefix = bars.slice(Math.max(0, k - 999), k + 1);
    const close = (bars[k] as Bar).t + HOUR;
    const h4 = resample(bars, HOUR, 4 * HOUR).filter((x) => x.t + 4 * HOUR <= close).slice(-300);
    const d1 = resample(bars, HOUR, 24 * HOUR).filter((x) => x.t + 24 * HOUR <= close).slice(-300);
    const v = await analyze({ instrument: binanceSpot, timeframe: "1h", tfMs: HOUR, bars: prefix, lastPrice: (bars[k] as Bar).c, mtf: [{ timeframe: "1d", bars: d1 }, { timeframe: "4h", bars: h4 }], now: close, llm: null });
    expect(d?.bias).toBe(v.bias);
    expect(d?.confidenceScore).toBe(v.confidenceScore);
    expect(d?.setup).toBe(v.setup);
    expect(d?.plan?.entry ?? null).toBe(v.plan?.entry ?? null);
    expect(d?.plan?.stop ?? null).toBe(v.plan?.stop ?? null);
  });

  it("never calls a model and records the fixed engine fingerprint", async () => {
    expect(engineFingerprint()).toMatch(/^[0-9a-f]{16}$/);
    expect(engineFingerprint()).toBe(engineFingerprint());
    expect(ENGINE_PARAMS.window).toBe(1000);
    const a = await run();
    expect(a.every((d) => ["long", "short", "neutral", "no_trade"].includes(d.bias))).toBe(true);
    expect(a.some((d) => d.plan)).toBe(true);
    for (const d of a) if (d.plan) expect(d.plan.side === "long" ? d.plan.stop < d.plan.entry && d.plan.entry < d.plan.target1 : d.plan.target1 < d.plan.entry && d.plan.entry < d.plan.stop).toBe(true);
  });
});
