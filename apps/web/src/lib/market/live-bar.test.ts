import { IndicatorBank } from "@insightaxis/indicators";
import { describe, expect, it } from "vitest";
import { LiveBarAssembler, type BarEvent, type Kline, type Trade } from "./live-bar";
import { applyEvents } from "./series";
import type { Bar } from "./types";
import { binance, bybitLinear, bybitSpot, directRoute } from "./venues";

const M = 60_000;
const T0 = 1_800_000_000_000 - (1_800_000_000_000 % M); // a minute boundary

let nextId = 1;
const trade = (t: number, p: number, q = 1): Trade => ({ p, q, seq: nextId++, T: t });

/** Exact OHLCV of a set of trades (what the exchange's kline would say). */
function aggregate(t: number, trades: Trade[], closed: boolean): Bar {
  return {
    t,
    o: (trades[0] as Trade).p,
    h: Math.max(...trades.map((x) => x.p)),
    l: Math.min(...trades.map((x) => x.p)),
    c: (trades.at(-1) as Trade).p,
    v: trades.reduce((s, x) => s + x.q, 0),
    closed,
  };
}

function klineOf(t: number, trades: Trade[], x: boolean, cut: number | null = (trades.at(-1) as Trade).seq): Kline {
  const b = aggregate(t, trades, x);
  return { t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, x, cut };
}

const last = (evs: BarEvent[]) => evs.at(-1);

describe("LiveBarAssembler", () => {
  it("builds the forming bar from trades", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(trade(T0 + 1, 100, 2));
    a.onTrade(trade(T0 + 2, 103, 1));
    expect(last(a.onTrade(trade(T0 + 3, 99, 0.5)))).toEqual({ kind: "forming", bar: { t: T0, o: 100, h: 103, l: 99, c: 99, v: 3.5, closed: false } });
  });

  it("a kline rebases the bar and keeps only trades after its cut (no double count)", () => {
    const a = new LiveBarAssembler(M);
    const ts = [trade(T0 + 1, 100), trade(T0 + 2, 101), trade(T0 + 3, 102)];
    ts.forEach((t) => a.onTrade(t));
    expect(last(a.onKline(klineOf(T0, ts.slice(0, 2), false)))).toEqual({ kind: "forming", bar: aggregate(T0, ts, false) });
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
    const missed = trade(T0 + 59_500, 104, 0.25);
    expect(a.onKline(klineOf(T0, [...first, missed], true))).toEqual([{ kind: "amend", bar: aggregate(T0, [...first, missed], true) }]);
    const b = new LiveBarAssembler(M);
    first.forEach((t) => b.onTrade(t));
    b.onTrade(trade(T0 + M + 5, 106));
    expect(b.onKline(klineOf(T0, first, true))).toEqual([]);
  });

  it("closes as final when the final kline arrives before any next-bucket trade", () => {
    const a = new LiveBarAssembler(M);
    const ts = [trade(T0 + 1, 100), trade(T0 + 2, 99)];
    ts.forEach((t) => a.onTrade(t));
    expect(a.onKline(klineOf(T0, ts, true))).toEqual([{ kind: "close", final: true, bar: aggregate(T0, ts, true) }]);
    expect(a.formingBar).toBeNull();
    expect(a.onTrade(trade(T0 + 3, 98))).toEqual([]);
  });

  it("fills empty buckets with flat bars, or not, per venue", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(trade(T0 + 1, 100));
    const ev = a.onTrade(trade(T0 + 3 * M + 1, 101));
    expect(ev.map((e) => (e.kind === "resync" ? e.kind : `${e.kind}@${(e.bar.t - T0) / M}`))).toEqual(["close@0", "close@1", "close@2", "forming@3"]);
    expect(ev[1]).toMatchObject({ bar: { o: 100, h: 100, l: 100, c: 100, v: 0 } });
    const b = new LiveBarAssembler(M, { fillGaps: false });
    b.onTrade(trade(T0 + 1, 100));
    expect(b.onTrade(trade(T0 + 3 * M + 1, 101)).map((e) => e.kind)).toEqual(["close", "forming"]);
  });

  it("asks for a resync after a long gap", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(trade(T0 + 1, 100));
    expect(last(a.onTrade(trade(T0 + 1000 * M, 101)))).toMatchObject({ kind: "resync" });
  });

  it("klines without a cut (venue does not say) are used only when final", () => {
    const a = new LiveBarAssembler(M);
    const ts = [trade(T0 + 1, 100), trade(T0 + 2, 101)];
    ts.forEach((t) => a.onTrade(t));
    expect(a.onKline({ ...klineOf(T0, ts.slice(0, 1), false), cut: null })).toEqual([]);
    expect(a.formingBar).toMatchObject(aggregate(T0, ts, false));
    expect(a.onKline({ ...klineOf(T0, ts, true), cut: null })[0]).toMatchObject({ kind: "close", final: true });
  });

  it("after a REST seed, buffered trades already in the snapshot are not added again", () => {
    const a = new LiveBarAssembler(M);
    const before = [trade(T0 + 1, 100), trade(T0 + 2, 101)];
    a.seed([{ t: T0 - M, o: 90, h: 95, l: 89, c: 94, v: 10, closed: true }, aggregate(T0, before, false)], (before.at(-1) as Trade).seq);
    for (const t of before) expect(a.onTrade(t)).toEqual([]);
    const after = trade(T0 + 3, 102);
    expect(last(a.onTrade(after))).toEqual({ kind: "forming", bar: aggregate(T0, [...before, after], false) });
    expect(last(a.onKline(klineOf(T0, before.slice(0, 1), false)))).toEqual({ kind: "forming", bar: aggregate(T0, [...before, after], false) });
  });

  it("matches exact aggregation on a long randomized stream with lagging klines", () => {
    let s = 42;
    const rnd = (): number => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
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
      if (i % 20 === 0) {
        const covered = list.slice(0, Math.max(1, list.length - Math.floor(rnd() * 3)));
        for (const ev of a.onKline(klineOf(b, covered, false))) if (ev.kind === "close") closed.push(ev.bar);
      }
    }
    const byT = new Map(closed.map((b) => [b.t, b]));
    for (const [b, list] of buckets) {
      const got = byT.get(b);
      if (!got) continue;
      const exp = aggregate(b, list, true);
      expect([got.o, got.h, got.l, got.c]).toEqual([exp.o, exp.h, exp.l, exp.c]);
      expect(got.v).toBeCloseTo(exp.v, 9);
    }
  });
});

describe("applyEvents (bar array + indicator bank stay consistent)", () => {
  const specs = [{ kind: "rsi" as const, period: 3 }];
  const mk = (i: number, c: number, closed = true): Bar => ({ t: T0 + i * M, o: c, h: c + 1, l: c - 1, c, v: 1, closed });

  function fresh(n: number) {
    const bars: Bar[] = Array.from({ length: n }, (_, i) => mk(i, 100 + i));
    bars.push(mk(n, 200, false));
    const bank = new IndicatorBank(specs);
    bank.load(bars);
    return { bars, bank };
  }

  it("forming, close, amend and implicit commit of a stale forming bar", () => {
    const { bars, bank } = fresh(10);
    expect(applyEvents(bars, bank, [{ kind: "forming", bar: mk(10, 201, false) }])).toHaveLength(1);
    // A forming bar for the next bucket implicitly closes bucket 10 as it stood.
    const u = applyEvents(bars, bank, [{ kind: "forming", bar: mk(11, 202, false) }]) as { bar: Bar }[];
    expect(u.map((x) => [x.bar.t, x.bar.closed])).toEqual([
      [T0 + 10 * M, true],
      [T0 + 11 * M, false],
    ]);
    expect(bank.lastCommittedTime).toBe(T0 + 10 * M);
    // Amend the committed bar, then compare against a clean recompute.
    applyEvents(bars, bank, [{ kind: "amend", bar: mk(10, 150) }]);
    const clean = new IndicatorBank(specs);
    const cols = clean.load(bars);
    expect(bank.peek(bars.at(-1) as Bar)[0]).toBeCloseTo(cols[0]?.[bars.length - 1] as number, 12);
    expect(bars.filter((b) => !b.closed)).toHaveLength(1);
    expect(bars.map((b) => b.t)).toEqual([...bars.map((b) => b.t)].sort((x, y) => x - y));
  });

  it("ignores events older than the committed history and amends for unseen bars", () => {
    const { bars, bank } = fresh(5);
    const before = bars.length;
    expect(applyEvents(bars, bank, [{ kind: "close", bar: mk(1, 1), final: true }])).toEqual([]);
    expect(applyEvents(bars, bank, [{ kind: "amend", bar: mk(9, 1) }])).toEqual([]);
    expect(bars.length).toBe(before);
    expect(applyEvents(bars, bank, [{ kind: "resync", reason: "x" }])).toBe("resync");
  });

  it("backfill: a run of closes after a disconnect commits in order", () => {
    const { bars, bank } = fresh(5);
    const ev: BarEvent[] = [5, 6, 7].map((i) => ({ kind: "close", bar: mk(i, 300 + i), final: true }));
    ev.push({ kind: "forming", bar: mk(8, 310, false) });
    const u = applyEvents(bars, bank, ev) as { bar: Bar }[];
    expect(u.map((x) => (x.bar.t - T0) / M)).toEqual([5, 6, 7, 8]);
    expect(bank.lastCommittedTime).toBe(T0 + 7 * M);
  });
});

describe("venue payload parsing", () => {
  it("Binance aggTrade, kline and miniTicker", () => {
    const tr = binance.parse(JSON.stringify({ stream: "btcusdt@aggTrade", data: { e: "aggTrade", E: 2, s: "BTCUSDT", p: "60000.10", q: "0.005", f: 100, l: 101, T: 1 } }));
    expect(tr).toEqual({ kind: "trades", sym: "btcusdt", eventTime: 2, trades: [{ p: 60000.1, q: 0.005, seq: 101, T: 1 }] });
    const k = binance.parse(
      JSON.stringify({ data: { e: "kline", E: 5, s: "BTCUSDT", k: { t: 0, i: "1m", o: "1", c: "2", h: "3", l: "0.5", v: "10", x: false, L: 9 } } }),
    );
    expect(k).toEqual({ kind: "kline", sym: "btcusdt", eventTime: 5, tf: "1m", kline: { t: 0, o: 1, h: 3, l: 0.5, c: 2, v: 10, x: false, cut: 9 } });
    const m = binance.parse(JSON.stringify({ data: { e: "24hrMiniTicker", E: 7, s: "ETHUSDT", c: "3000", o: "2900", h: "3100", l: "2800", q: "15000" } }));
    expect(m).toMatchObject({ kind: "ticker", sym: "ethusdt", ticker: { last: 3000, ref: 2900, quoteVolume: 15000 } });
    expect(binance.parse(JSON.stringify({ result: null, id: 1 }))).toEqual({ kind: "other" });
  });

  it("Bybit publicTrade and kline (real payload shapes)", () => {
    const tr = bybitSpot.parse(
      JSON.stringify({
        topic: "publicTrade.BTCUSDT",
        ts: 1795303139321,
        type: "snapshot",
        data: [
          { i: "2290000001276520921", T: 1795303139319, p: "60242.9", v: "0.000083", S: "Buy", s: "BTCUSDT" },
          { i: "2290000001276520922", T: 1795303139320, p: "60243.0", v: "0.015", S: "Buy", s: "BTCUSDT" },
        ],
      }),
    );
    expect(tr).toEqual({
      kind: "trades",
      sym: "BTCUSDT",
      eventTime: 1795303139321,
      trades: [
        { p: 60242.9, q: 0.000083, seq: 1795303139319, T: 1795303139319 },
        { p: 60243, q: 0.015, seq: 1795303139320, T: 1795303139320 },
      ],
    });
    const k = bybitLinear.parse(
      JSON.stringify({
        type: "snapshot",
        topic: "kline.240.BTCUSDT",
        data: [{ start: 1795302900000, end: 1795302959999, interval: "240", open: "60264.2", close: "60249.6", high: "60264.3", low: "60249.6", volume: "2.014", confirm: false, timestamp: 1795302907659 }],
        ts: 1795302907659,
      }),
    );
    expect(k).toEqual({
      kind: "kline",
      sym: "BTCUSDT",
      eventTime: 1795302907659,
      tf: "4h",
      kline: { t: 1795302900000, o: 60264.2, h: 60264.3, l: 60249.6, c: 60249.6, v: 2.014, x: false, cut: 1795302907659 },
    });
    expect(bybitSpot.parse(JSON.stringify({ success: true, op: "subscribe" }))).toEqual({ kind: "other" });
  });

  it("routes instruments to direct adapters or the relay", () => {
    expect(directRoute("binance", "BTC/USDT", "spot")).toMatchObject({ sym: "btcusdt" });
    expect(directRoute("binance", "BTC/USDT:USDT", "perp")).toMatchObject({ sym: "btcusdt", protocol: { id: "binance-perp" } });
    expect(directRoute("bybit", "BTC/USDT:USDT", "perp")).toMatchObject({ sym: "BTCUSDT", protocol: bybitLinear });
    expect(directRoute("coinbase", "BTC/USD", "spot")).toBeNull();
    expect(directRoute("yahoo", "AAPL", "cash")).toBeNull();
    expect(bybitSpot.subscribe(Array.from({ length: 23 }, (_, i) => `t${i}`), 1)).toHaveLength(3);
  });
});
