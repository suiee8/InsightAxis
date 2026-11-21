import { describe, expect, it } from "vitest";
import { parseCombined } from "./binance";
import { LiveBarAssembler, type BarEvent, type Kline, type Trade } from "./live-bar";
import type { Bar } from "./types";

const M = 60_000;
const T0 = 1_800_000_000_000 - (1_800_000_000_000 % M); // a minute boundary

let nextId = 1;
const trade = (t: number, p: number, q = 1): Trade => {
  const id = nextId++;
  return { p, q, f: id, l: id, T: t };
};

/** Exact OHLCV of a set of trades (what the exchange's kline would say). */
function aggregate(t: number, trades: Trade[], closed: boolean): Bar {
  const first = trades[0] as Trade;
  return {
    t,
    o: first.p,
    h: Math.max(...trades.map((x) => x.p)),
    l: Math.min(...trades.map((x) => x.p)),
    c: (trades.at(-1) as Trade).p,
    v: trades.reduce((s, x) => s + x.q, 0),
    closed,
  };
}

function klineOf(t: number, trades: Trade[], x: boolean): Kline {
  const b = aggregate(t, trades, x);
  return { t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, x, L: (trades.at(-1) as Trade).l };
}

const last = (evs: BarEvent[]) => evs.at(-1);

describe("LiveBarAssembler", () => {
  it("builds the forming bar from trades", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(trade(T0 + 1, 100, 2));
    a.onTrade(trade(T0 + 2, 103, 1));
    const ev = a.onTrade(trade(T0 + 3, 99, 0.5));
    expect(last(ev)).toEqual({ kind: "forming", bar: { t: T0, o: 100, h: 103, l: 99, c: 99, v: 3.5, closed: false } });
  });

  it("a kline rebases the bar and keeps only trades after its last trade id (no double count)", () => {
    const a = new LiveBarAssembler(M);
    const ts = [trade(T0 + 1, 100, 1), trade(T0 + 2, 101, 1), trade(T0 + 3, 102, 1)];
    ts.forEach((t) => a.onTrade(t));
    // Kline covers the first two trades only; the third arrived before the kline did.
    const ev = a.onKline(klineOf(T0, ts.slice(0, 2), false));
    expect(last(ev)).toEqual({ kind: "forming", bar: aggregate(T0, ts, false) });
    // A trade the kline already covers is ignored if it arrives late.
    expect(a.onTrade({ ...(ts[0] as Trade) })).toEqual([]);
    expect(a.formingBar?.v).toBe(3);
  });

  it("closes provisionally on rollover, then amends from the final kline", () => {
    const a = new LiveBarAssembler(M);
    const first = [trade(T0 + 1, 100), trade(T0 + 59_000, 105)];
    first.forEach((t) => a.onTrade(t));
    const roll = a.onTrade(trade(T0 + M + 5, 106));
    expect(roll.map((e) => e.kind)).toEqual(["close", "forming"]);
    expect(roll[0]).toMatchObject({ kind: "close", final: false, bar: { t: T0, c: 105, v: 2, closed: true } });
    // The exchange saw one more trade in the old bucket that we missed.
    const missed = trade(T0 + 59_500, 104, 0.25);
    const amend = a.onKline(klineOf(T0, [...first, missed], true));
    expect(amend).toEqual([{ kind: "amend", bar: aggregate(T0, [...first, missed], true) }]);
    // Final kline equal to what we had: no amend.
    const b = new LiveBarAssembler(M);
    first.forEach((t) => b.onTrade(t));
    b.onTrade(trade(T0 + M + 5, 106));
    expect(b.onKline(klineOf(T0, first, true))).toEqual([]);
  });

  it("closes as final when the x=true kline arrives before any next-bucket trade", () => {
    const a = new LiveBarAssembler(M);
    const ts = [trade(T0 + 1, 100), trade(T0 + 2, 99)];
    ts.forEach((t) => a.onTrade(t));
    expect(a.onKline(klineOf(T0, ts, true))).toEqual([{ kind: "close", final: true, bar: aggregate(T0, ts, true) }]);
    expect(a.formingBar).toBeNull();
    expect(a.onTrade(trade(T0 + 3, 98))).toEqual([]); // late trade for a closed bucket
  });

  it("fills empty buckets with flat zero-volume bars, as Binance does", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(trade(T0 + 1, 100));
    const ev = a.onTrade(trade(T0 + 3 * M + 1, 101));
    expect(ev.map((e) => (e.kind === "resync" ? e.kind : `${e.kind}@${(e.bar.t - T0) / M}`))).toEqual(["close@0", "close@1", "close@2", "forming@3"]);
    expect(ev[1]).toMatchObject({ bar: { o: 100, h: 100, l: 100, c: 100, v: 0 } });
  });

  it("asks for a resync after a long gap instead of inventing hundreds of bars", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(trade(T0 + 1, 100));
    expect(last(a.onTrade(trade(T0 + 1000 * M, 101)))).toMatchObject({ kind: "resync" });
  });

  it("after a REST seed, buffered trades already in the snapshot are not added again", () => {
    const a = new LiveBarAssembler(M);
    const before = [trade(T0 + 1, 100, 1), trade(T0 + 2, 101, 1)];
    const rest: Bar[] = [
      { t: T0 - M, o: 90, h: 95, l: 89, c: 94, v: 10, closed: true },
      { ...aggregate(T0, before, false) },
    ];
    a.seed(rest, (before.at(-1) as Trade).l);
    for (const t of before) expect(a.onTrade(t)).toEqual([]); // replayed buffer
    const after = trade(T0 + 3, 102, 1);
    expect(last(a.onTrade(after))).toEqual({ kind: "forming", bar: aggregate(T0, [...before, after], false) });
    // The next kline only covers the first trade; result is still exact.
    expect(last(a.onKline(klineOf(T0, before.slice(0, 1), false)))).toEqual({
      kind: "forming",
      bar: aggregate(T0, [...before, after], false),
    });
  });

  it("matches exact aggregation on a long randomized stream with interleaved klines", () => {
    let s = 42;
    const rnd = (): number => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const a = new LiveBarAssembler(M);
    const buckets = new Map<number, Trade[]>();
    const closed: Bar[] = [];
    let price = 100;
    let t = T0;
    for (let i = 0; i < 5000; i++) {
      t += Math.floor(rnd() * 900);
      price = Math.max(1, price + (rnd() - 0.5));
      const tr = trade(t, Math.round(price * 100) / 100, Math.round(rnd() * 1000) / 1000);
      const b = t - (t % M);
      const list = buckets.get(b) ?? [];
      list.push(tr);
      buckets.set(b, list);
      for (const ev of a.onTrade(tr)) if (ev.kind === "close") closed.push(ev.bar);
      // Every ~20 trades the exchange sends a (possibly lagging) kline for the current bucket.
      if (i % 20 === 0) {
        const covered = list.slice(0, Math.max(1, list.length - Math.floor(rnd() * 3)));
        for (const ev of a.onKline(klineOf(b, covered, false))) if (ev.kind === "close") closed.push(ev.bar);
      }
    }
    const byT = new Map(closed.map((b) => [b.t, b]));
    for (const [b, list] of buckets) {
      const got = byT.get(b);
      if (!got) continue; // the last bucket is still forming
      const exp = aggregate(b, list, true);
      expect(got.o).toBe(exp.o);
      expect(got.h).toBe(exp.h);
      expect(got.l).toBe(exp.l);
      expect(got.c).toBe(exp.c);
      expect(got.v).toBeCloseTo(exp.v, 9);
    }
    const lastBucket = Math.max(...buckets.keys());
    const f = a.formingBar as Bar;
    const exp = aggregate(lastBucket, buckets.get(lastBucket) as Trade[], false);
    expect(f.t).toBe(exp.t);
    expect(f.c).toBe(exp.c);
    expect(f.v).toBeCloseTo(exp.v, 9);
  });
});

describe("Binance payload parsing", () => {
  it("parses combined aggTrade, kline and miniTicker frames", () => {
    const tr = parseCombined(
      JSON.stringify({ stream: "btcusdt@aggTrade", data: { e: "aggTrade", E: 2, s: "BTCUSDT", a: 9, p: "60000.10", q: "0.005", f: 100, l: 101, T: 1, m: true, M: true } }),
    );
    expect(tr).toEqual({ kind: "trade", sym: "btcusdt", eventTime: 2, trade: { p: 60000.1, q: 0.005, f: 100, l: 101, T: 1 } });
    const k = parseCombined(
      JSON.stringify({
        stream: "btcusdt@kline_1m",
        data: { e: "kline", E: 5, s: "BTCUSDT", k: { t: 0, T: 59999, s: "BTCUSDT", i: "1m", f: 1, L: 9, o: "1", c: "2", h: "3", l: "0.5", v: "10", n: 9, x: false, q: "1", V: "1", Q: "1", B: "0" } },
      }),
    );
    expect(k).toEqual({ kind: "kline", sym: "btcusdt", eventTime: 5, interval: "1m", kline: { t: 0, o: 1, h: 3, l: 0.5, c: 2, v: 10, x: false, L: 9 } });
    const m = parseCombined(JSON.stringify({ stream: "ethusdt@miniTicker", data: { e: "24hrMiniTicker", E: 7, s: "ETHUSDT", c: "3000", o: "2900", h: "3100", l: "2800", v: "5", q: "15000" } }));
    expect(m).toMatchObject({ kind: "ticker", sym: "ethusdt", ticker: { last: 3000, open: 2900, quoteVolume: 15000 } });
    expect(parseCombined(JSON.stringify({ result: null, id: 1 }))).toEqual({ kind: "other" });
  });
});
