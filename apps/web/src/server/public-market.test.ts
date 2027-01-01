import { afterEach, expect, it, vi } from "vitest";
import { publicMarket } from "./public-market";

afterEach(() => { vi.unstubAllGlobals(); });
const request = (route: string, params: Record<string,string>) =>
  publicMarket("/api/v1/" + route, new URLSearchParams(params));

it("rejects unknown markets and intervals before contacting the exchange", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect((await request("quotes", {ids:"other:BTC/USDT"})).status).toBe(422);
  expect((await request("candles", {venue:"binance",symbol:"BTC/USDT",timeframe:"0m"})).status).toBe(422);
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps spot quotes available when the futures feed fails", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({
    closeTime:Date.now(), lastPrice:"11", openPrice:"10", highPrice:"12", lowPrice:"9",
    quoteVolume:"50", priceChangePercent:"10",
  })).mockRejectedValueOnce(Error()));
  const res = await request("quotes", {ids:"binance:BTC/USDT,binance:BTC/USDT:USDT"});
  expect(res.headers.get("x-ia-source")).toBe("binance");
  const body = await res.json();
  expect(Object.keys(body.quotes)).toEqual(["binance:BTC/USDT"]);
  expect(body.quotes["binance:BTC/USDT"].last).toBe(11);
});

it("maps perpetual candles, preserves taker volume and separates the forming bar", async () => {
  const now = Date.now();
  const fetch = vi.fn().mockResolvedValue(Response.json([now-60000,now].map(t =>
    [t,"10","11","9","10","4",t+59999,"40",3,"2"])));
  vi.stubGlobal("fetch",fetch);
  const res = await request("candles",{venue:"binance",symbol:"XAU/USDT:USDT",timeframe:"1m",since:String(now-60000)});
  expect(fetch.mock.calls[0]![0]).toContain("https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT");
  const body = await res.json();
  expect(body.columns.bv).toEqual([2,2]);
  expect(body.instrument.transport).toBe("direct");
  expect(body.columns.is_closed).toEqual([true,false]);
  expect(body.stale).toBe(false);
});
