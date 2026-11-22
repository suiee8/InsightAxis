import { describe, expect, it } from "vitest";
import { imbalance } from "./book";
import { binance } from "./venues";

describe("order-book imbalance (hand-computed)", () => {
  it("is (bid - ask) / (bid + ask) over the best levels", () => {
    // bids 3 + 2 + 1 = 6, asks 1 + 1 + 0 = 2 -> (6 - 2) / 8 = 0.5
    const r = imbalance([[100, 3], [99, 2], [98, 1]], [[101, 1], [102, 1], [103, 0]]);
    expect(r).toEqual({ obi: 0.5, bid: 6, ask: 2, levels: 3 });
  });

  it("is +1 with an empty ask side, -1 with an empty bid side, 0 when balanced", () => {
    expect(imbalance([[1, 5]], [])?.obi).toBe(1);
    expect(imbalance([], [[1, 5]])?.obi).toBe(-1);
    expect(imbalance([[1, 4]], [[2, 4]])?.obi).toBe(0);
  });

  it("only counts the best `levels` levels", () => {
    const bids: [number, number][] = [[10, 1], [9, 1], [8, 100]];
    const asks: [number, number][] = [[11, 1], [12, 1], [13, 1]];
    expect(imbalance(bids, asks, 2)?.obi).toBe(0); // the 100 at the third level is ignored
    expect(imbalance(bids, asks, 3)?.obi).toBeCloseTo((102 - 3) / 105, 12);
  });

  it("gives no value for an empty, negative or non-numeric book", () => {
    expect(imbalance([], [])).toBeNull();
    expect(imbalance([[1, 0]], [[2, 0]])).toBeNull();
    expect(imbalance([[1, -1]], [[2, 1]])).toBeNull();
    expect(imbalance([[1, Number.NaN]], [[2, 1]])).toBeNull();
  });
});

describe("Binance partial-depth message", () => {
  it("parses into a book keyed by symbol", () => {
    const raw = JSON.stringify({
      stream: "btcusdt@depth10@100ms",
      data: { lastUpdateId: 1, bids: [["100.5", "2"], ["100.4", "1.5"]], asks: [["100.6", "0.5"]] },
    });
    expect(binance.parse(raw)).toEqual({ kind: "book", sym: "btcusdt", eventTime: 0, bids: [[100.5, 2], [100.4, 1.5]], asks: [[100.6, 0.5]] });
  });

  it("reads the taker side of an aggregate trade and the taker-buy volume of a kline", () => {
    const trade = JSON.stringify({ stream: "btcusdt@aggTrade", data: { e: "aggTrade", E: 5, s: "BTCUSDT", p: "100", q: "2", l: 7, T: 5, m: false } });
    const t = binance.parse(trade);
    expect(t.kind === "trades" && t.trades[0]?.buy).toBe(true); // buyer was the taker
    const sold = JSON.stringify({ stream: "x", data: { e: "aggTrade", E: 5, s: "BTCUSDT", p: "100", q: "2", l: 8, T: 5, m: true } });
    const s = binance.parse(sold);
    expect(s.kind === "trades" && s.trades[0]?.buy).toBe(false);
    const kline = JSON.stringify({ stream: "x", data: { e: "kline", E: 9, s: "BTCUSDT", k: { t: 0, i: "1m", o: "1", h: "2", l: "0.5", c: "1.5", v: "10", V: "6.5", x: false, L: 3 } } });
    const k = binance.parse(kline);
    expect(k.kind === "kline" && k.kline.bv).toBe(6.5);
  });
});