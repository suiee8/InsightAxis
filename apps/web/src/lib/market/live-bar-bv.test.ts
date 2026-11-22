import { describe, expect, it } from "vitest";
import { LiveBarAssembler, sameBar, type BarEvent, type Kline, type Trade } from "./live-bar";
import type { Bar } from "./types";

const M = 60_000;
const T0 = 1_800_000_000_000 - (1_800_000_000_000 % M);
let id = 1000;
const tr = (t: number, p: number, q: number, buy?: boolean): Trade => ({ p, q, seq: id++, T: t, ...(buy === undefined ? {} : { buy }) });
const last = (evs: BarEvent[]): BarEvent | undefined => evs.at(-1);
const bar = (e: BarEvent | undefined): Bar => {
  if (!e || e.kind === "resync") throw new Error("no bar");
  return e.bar;
};

describe("buy volume in live bars", () => {
  it("is the sum of taker-buy trades, next to the total volume", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(tr(T0 + 1, 100, 2, true));
    a.onTrade(tr(T0 + 2, 101, 1, false));
    const b = bar(last(a.onTrade(tr(T0 + 3, 100.5, 0.5, true))));
    expect(b.v).toBe(3.5);
    expect(b.bv).toBe(2.5); // 2 + 0.5 bought, 1 sold: delta = 2 x 2.5 - 3.5 = 1.5
  });

  it("is absent when trades carry no side, so the bar never shows a guessed split", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(tr(T0 + 1, 100, 2));
    expect(bar(last(a.onTrade(tr(T0 + 2, 101, 1)))).bv).toBeUndefined();
  });

  it("a trade without a side drops the split of a bar that had one", () => {
    const a = new LiveBarAssembler(M);
    a.onTrade(tr(T0 + 1, 100, 2, true));
    expect(bar(last(a.onTrade(tr(T0 + 2, 101, 1)))).bv).toBeUndefined();
  });

  it("a kline sets the base and only later trades are added (no double count)", () => {
    const a = new LiveBarAssembler(M);
    const t1 = tr(T0 + 1, 100, 2, true);
    const t2 = tr(T0 + 2, 101, 1, false);
    a.onTrade(t1);
    a.onTrade(t2);
    // The exchange's kline already includes t1 and t2: volume 3, taker-buy volume 2.
    const k: Kline = { t: T0, o: 100, h: 101, l: 100, c: 101, v: 3, x: false, cut: t2.seq, bv: 2 };
    expect(bar(last(a.onKline(k))).bv).toBe(2);
    const t3 = tr(T0 + 3, 102, 4, true);
    const b = bar(last(a.onTrade(t3)));
    expect(b.v).toBe(7);
    expect(b.bv).toBe(6);
  });

  it("the final kline closes the bar with the exchange's own buy volume", () => {
    const a = new LiveBarAssembler(M);
    const t1 = tr(T0 + 1, 100, 2, true);
    a.onTrade(t1);
    const e = last(a.onKline({ t: T0, o: 100, h: 100, l: 100, c: 100, v: 2, x: true, cut: t1.seq, bv: 2 }));
    expect(e).toMatchObject({ kind: "close", final: true, bar: { bv: 2, closed: true } });
  });

  it("an amend is raised when only the buy volume differs", () => {
    const a = new LiveBarAssembler(M);
    const t1 = tr(T0 + 1, 100, 2, true);
    a.onTrade(t1);
    a.onTrade(tr(T0 + M + 1, 100, 1, true)); // the next bucket closes the first one provisionally
    const e = a.onKline({ t: T0, o: 100, h: 100, l: 100, c: 100, v: 2, x: true, cut: t1.seq, bv: 1.5 });
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ kind: "amend", bar: { bv: 1.5 } });
  });

  it("flat bars for empty buckets carry a zero split only if the venue reported one", () => {
    const withSplit = new LiveBarAssembler(M);
    withSplit.onTrade(tr(T0 + 1, 100, 1, true));
    const evs = withSplit.onTrade(tr(T0 + 3 * M + 1, 100, 1, true));
    const flats = evs.filter((e) => e.kind === "close").map((e) => bar(e));
    expect(flats.map((b) => b.bv)).toEqual([1, 0, 0]);
    const without = new LiveBarAssembler(M);
    without.onTrade(tr(T0 + 1, 100, 1));
    const e2 = without.onTrade(tr(T0 + 2 * M + 1, 100, 1)).filter((e) => e.kind === "close").map((e) => bar(e));
    expect(e2.every((b) => b.bv === undefined)).toBe(true);
  });

  it("sameBar compares the split too", () => {
    const a: Bar = { t: 0, o: 1, h: 1, l: 1, c: 1, v: 2, closed: true, bv: 1 };
    expect(sameBar(a, { ...a })).toBe(true);
    expect(sameBar(a, { ...a, bv: 2 })).toBe(false);
    const { bv: _drop, ...noSplit } = a;
    void _drop;
    expect(sameBar(a, noSplit)).toBe(false);
    expect(sameBar(noSplit, { ...noSplit })).toBe(true);
  });
});
