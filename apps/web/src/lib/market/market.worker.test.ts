import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVE_MARKETS } from "../markets";
import { streamKey, type FromWorker, type ToWorker } from "./types";

// Exercise the actual worker and bar assembler without depending on market activity.
const minute = 1_800_000_000_000;
const messages: FromWorker[] = [];
const sockets: TestSocket[] = [];
class TestSocket {
  static OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  send = vi.fn();
  constructor(readonly url: string) { sockets.push(this); }
  connect() {
    this.readyState = TestSocket.OPEN;
    this.onopen?.();
  }
  close() {
    this.readyState = 3;
    this.onclose?.({ code: 1006 });
  }
  receive(data: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ data }) });
  }
}

const scope = globalThis as unknown as { onmessage(event: MessageEvent<ToWorker>): void };
const send = (data: ToWorker) => scope.onmessage(new MessageEvent("message", { data }));
const statuses = () => messages.filter(m => m.type === "stream-status").map(m => m.status);
const updates = () => messages.filter(m => m.type === "updates").flatMap(m => m.updates);
let failRefresh = false;
let requests = 0;
const marketFetch = async (path: string) => {
  const url = new URL(path, "https://example.org");
  const market = ACTIVE_MARKETS.find(m => m.symbol === url.searchParams.get("symbol"))!;
  const instrument = { ...market, market_type: market.marketType, transport: "direct", delayed: false, timeframes: ["1m"] };
  if (url.pathname.endsWith("/instrument")) return Response.json(instrument);
  requests++;
  if (failRefresh) return Response.json({}, { status: 503 });
  return Response.json({
    source: "binance", instrument, stale: false, delayed: false, fetched_at: Date.now(), has_more: false,
    columns: { ts: [minute - 60_000, minute], o: [10, 10], h: [10, 12], l: [10, 9],
      c: [10, requests === 1 ? 10 : 11], v: [2, 3], is_closed: [true, false] },
  });
};

async function open(index: number, live = true) {
  vi.stubEnv("NEXT_PUBLIC_APP_MODE", "demo");
  vi.stubEnv("NEXT_PUBLIC_LIVE_MARKETS", String(live));
  await import("./market.worker");
  const market = ACTIVE_MARKETS[index]!;
  const ref = { venue: market.venue, symbol: market.symbol, tf: "1m" } as const;
  send({ type: "configure", wsUrls: {
    binance: "wss://data-stream.binance.vision", "binance-perp": "wss://fstream.binance.com/market",
  } });
  send({ type: "open", ref, specs: [], historyBars: 50 });
  await vi.advanceTimersByTimeAsync(1);
  return streamKey(ref);
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(minute + 10_000);
  vi.stubGlobal("performance", { timeOrigin: 0, now: () => Date.now() });
  vi.stubGlobal("WebSocket", TestSocket);
  vi.stubGlobal("onmessage", null);
  vi.stubGlobal("postMessage", (message: FromWorker) => messages.push(message));
  vi.stubGlobal("fetch", marketFetch);
  messages.length = sockets.length = requests = 0;
  failRefresh = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("public chart worker", () => {
  it("ignores messages carrying a foreign origin", async () => {
    await open(0);
    const before = requests;
    const market = ACTIVE_MARKETS[1]!;
    const data: ToWorker = {
      type: "open", ref: { venue: market.venue, symbol: market.symbol, tf: "1m" }, specs: [], historyBars: 50,
    };
    scope.onmessage(new MessageEvent("message", { data, origin: "https://other.example" }));
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toBe(before);
  });

  it.each(ACTIVE_MARKETS.map((market, i) => [market.id, i] as const))("streams %s trades and candles after history", async (_, i) => {
    const key = await open(i);
    const market = ACTIVE_MARKETS[i]!;
    const s = market.symbol.split("/")[0] + "USDT";
    const socket = sockets[0]!;
    expect(socket.url).toContain(market.marketType === "spot" ? "data-stream.binance.vision/stream" : "fstream.binance.com/market/stream");
    expect(socket.url).toContain(s.toLowerCase() + "@aggTrade");
    expect(socket.url).toContain(s.toLowerCase() + "@kline_1m");
    socket.connect();
    expect(statuses().at(-1)?.state).toBe("waiting");
    socket.receive({ e: "aggTrade", s, E: Date.now() - 60_000, T: Date.now(), p: "8", q: "3", l: 6 });
    expect(updates()).toHaveLength(0);
    socket.receive({ e: "aggTrade", s, E: Date.now(), T: Date.now(), p: "13", q: "3", l: 7 });
    expect(statuses().at(-1)).toMatchObject({ key, state: "live", transport: "direct", dataTime: Date.now() });
    expect(updates().at(-1)?.bar).toMatchObject({ c: 13, h: 13, v: 6 });
    socket.receive({ e: "aggTrade", s, E: Date.now(), T: Date.now(), p: "13", q: "3", l: 7 });
    socket.receive({ e: "aggTrade", s, E: Date.now(), T: Date.now(), p: "bad", q: "3", l: 8 });
    expect(updates()).toHaveLength(1);
    socket.receive({ e: "kline", s, E: Date.now(), k: { t: minute, i: "1m", o: "10", h: "13", l: "9", c: "12", v: "8", x: false, L: 8 } });
    socket.receive({ e: "kline", s, E: Date.now(), k: { t: minute, i: "1m", o: "10", h: "13", l: "9", c: "10", v: "3", x: false, L: 6 } });
    socket.receive({ e: "kline", s, E: Date.now(), k: { t: minute, i: "1m", o: "10", h: "13", l: "9", c: "20", v: "8", x: false, L: 9 } });
    expect(updates().at(-1)?.bar).toMatchObject({ c: 12, v: 8, closed: false });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(requests).toBe(1);
    send({ type: "close", key });
    socket.receive({ e: "aggTrade", s, E: Date.now(), T: Date.now(), p: "15", q: "3", l: 9 });
    expect(updates().at(-1)?.bar.c).toBe(12);
  });

  it("refreshes silent charts, retains history on failure, then recovers on an exchange event", async () => {
    await open(2);
    const socket = sockets[0]!;
    socket.connect();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(statuses().at(-1)).toMatchObject({ state: "polling", transport: "poll", dataTime: null });
    expect(updates().at(-1)?.bar.c).toBe(11);
    failRefresh = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(statuses().at(-1)?.state).toBe("stale");
    expect(messages.filter(m => m.type === "snapshot")).toHaveLength(1);
    socket.receive({ e: "aggTrade", s: "XAUUSDT", E: Date.now(), T: Date.now(), p: "12", q: "1", l: 10 });
    expect(statuses().at(-1)).toMatchObject({ state: "live", transport: "direct", dataTime: Date.now() });
    expect(updates().at(-1)?.bar.c).toBe(12);
    socket.close();
    expect(statuses().at(-1)?.state).toBe("reconnecting");
  });

  it("draws a silver trade immediately during a slow refresh and ignores the older HTTP price", async () => {
    await open(3);
    const socket = sockets[0]!;
    socket.connect();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal("fetch", async (path: string) => { await pending; return marketFetch(path); });
    await vi.advanceTimersByTimeAsync(5_000);
    socket.receive({ e: "aggTrade", s: "XAGUSDT", E: Date.now(), T: Date.now(), p: "12", q: "1", l: 17 });
    expect(updates().at(-1)?.bar.c).toBe(12);
    release();
    await vi.advanceTimersByTimeAsync(50);
    expect(requests).toBe(2);
    expect(updates().at(-1)?.bar.c).toBe(12);
    expect(statuses().at(-1)).toMatchObject({ state: "live", transport: "direct" });
  });

  it("shares one socket per product across watchlist markets, with no chart needed", async () => {
    const key = await open(0);
    send({ type: "tickers", items: [...ACTIVE_MARKETS] });
    send({ type: "close", key });
    expect(sockets).toHaveLength(2);
    for (const socket of sockets) socket.connect();
    for (const market of ACTIVE_MARKETS) {
      const s = market.symbol.split("/")[0] + "USDT";
      sockets[market.marketType === "spot" ? 0 : 1]!.receive({ e: "24hrMiniTicker", s, E: Date.now(), c: "11", o: "10" });
    }
    await vi.advanceTimersByTimeAsync(300);
    const tickers = messages.filter(m => m.type === "tickers").flatMap(m => m.tickers);
    expect(tickers.map(t => t.key)).toEqual(ACTIVE_MARKETS.map(m => m.venue + ":" + m.symbol));
  });

  it("leaves offline demonstrations disconnected", async () => {
    await open(0, false);
    send({ type: "tickers", items: [...ACTIVE_MARKETS] });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sockets).toHaveLength(0);
    expect(requests).toBe(1);
    expect(statuses().at(-1)?.state).toBe("stale");
  });
});
