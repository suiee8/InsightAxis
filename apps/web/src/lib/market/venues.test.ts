import { describe, expect, it } from "vitest";
import { directRoute, tickerRoute } from "./venues";

describe("Binance market quotes", () => {
  it("reads a USD-M mini ticker from the routed market endpoint", () => {
    const route = tickerRoute("binance", "XAU/USDT:USDT", "perp");
    expect(route?.sym).toBe("xauusdt");
    expect(route?.protocol.url("wss://fstream.binance.com/market", [route.protocol.tickerStream(route.sym)]))
      .toBe("wss://fstream.binance.com/market/stream?streams=xauusdt@miniTicker");
    expect(route?.protocol.parse(JSON.stringify({
      stream: "xauusdt@miniTicker",
      data: { e: "24hrMiniTicker", E: 1796821200000, s: "XAUUSDT", c: "4199.25", o: "4180.00", h: "4220.00", l: "4170.00", q: "531390.10" },
    }))).toMatchObject({
      kind: "ticker", sym: "xauusdt", eventTime: 1796821200000,
      ticker: { last: 4199.25, ref: 4180 },
    });
    expect(directRoute("binance", "XAU/USDT:USDT", "perp")?.protocol).toBe(route?.protocol);
  });

  it.each(["XAU", "XAG", "BTC", "ETH"])("routes %s perpetual trades and candles separately from spot", base => {
    const symbol = base + "/USDT:USDT";
    const native = base.toLowerCase() + "usdt";
    const route = directRoute("binance", symbol, "perp")!;
    expect(route.sym).toBe(native);
    expect(route.protocol.id).toBe("binance-perp");
    expect(route.protocol).not.toBe(directRoute("binance", base + "/USDT", "spot")?.protocol);
    expect(route.protocol.chartStreams(native, "1m")).toEqual([native + "@aggTrade", native + "@kline_1m"]);
    expect(route.protocol.parse(JSON.stringify({
      stream: native + "@aggTrade",
      data: { e: "aggTrade", E: 1002, s: base + "USDT", p: "42.51", q: "3", f: 9, l: 11, T: 1000, m: false },
    }))).toMatchObject({ kind: "trades", sym: native, trades: [{ p: 42.51, q: 3, seq: 11, buy: true }] });
  });
});
