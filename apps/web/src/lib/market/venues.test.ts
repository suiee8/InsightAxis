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
    expect(directRoute("binance", "XAU/USDT:USDT", "perp")).toBeNull();
  });
});
