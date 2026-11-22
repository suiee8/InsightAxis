// Browser-direct exchange adapters: stream naming, subscribe messages and payload parsing.
// Only public market-data endpoints are used; nothing here is authenticated.

import type { Kline, Trade } from "./live-bar";
import type { SocketProtocol } from "./socket";
import type { Timeframe } from "./types";

export interface ParsedTicker {
  last: number;
  ref: number | null;
  high: number | null;
  low: number | null;
  quoteVolume: number | null;
}

export type Parsed =
  | { kind: "trades"; sym: string; eventTime: number; trades: Trade[] }
  | { kind: "kline"; sym: string; eventTime: number; tf: Timeframe; kline: Kline }
  | { kind: "ticker"; sym: string; eventTime: number; ticker: ParsedTicker }
  | { kind: "other" };

/** A venue's socket protocol plus its payload parser and stream naming. */
export interface Protocol extends SocketProtocol {
  parse(raw: string): Parsed;
  /** Streams for a chart (trades + klines) and for a watchlist ticker. */
  chartStreams(sym: string, tf: Timeframe): string[];
  tickerStream(sym: string): string;
}

const num = (s: string | undefined): number => (s === undefined ? Number.NaN : Number.parseFloat(s));
const opt = (s: string | undefined): number | null => {
  const x = num(s);
  return Number.isFinite(x) ? x : null;
};

function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

// ---- Binance spot -----------------------------------------------------------------------

const BINANCE_TF: Record<string, Timeframe> = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1h", "4h": "4h", "1d": "1d" };

export const binance: Protocol = {
  id: "binance",
  url: (base, streams) => `${base}/stream?streams=${streams.join("/")}`,
  streamsInUrl: true,
  subscribe: (streams, id) => chunk(streams, 50).map((p, k) => JSON.stringify({ method: "SUBSCRIBE", params: p, id: id + k })),
  unsubscribe: (streams, id) => chunk(streams, 50).map((p, k) => JSON.stringify({ method: "UNSUBSCRIBE", params: p, id: id + k })),
  // Binance allows 5 incoming control messages per second per connection.
  controlSpacingMs: 250,
  chartStreams: (sym, tf) => [`${sym}@aggTrade`, `${sym}@kline_${tf}`],
  tickerStream: (sym) => `${sym}@miniTicker`,
  parse(raw) {
    const msg = JSON.parse(raw) as { data?: Record<string, unknown> & { e?: string } };
    const d = msg.data;
    if (!d || typeof d !== "object") return { kind: "other" };
    if (d.e === "aggTrade") {
      const a = d as unknown as { E: number; s: string; p: string; q: string; l: number; T: number };
      return { kind: "trades", sym: a.s.toLowerCase(), eventTime: a.E, trades: [{ p: num(a.p), q: num(a.q), seq: a.l, T: a.T }] };
    }
    if (d.e === "kline") {
      const r = d as unknown as { E: number; s: string; k: { t: number; i: string; o: string; h: string; l: string; c: string; v: string; x: boolean; L: number } };
      const k = r.k;
      const tf = BINANCE_TF[k.i];
      if (!tf) return { kind: "other" };
      return {
        kind: "kline",
        sym: r.s.toLowerCase(),
        eventTime: r.E,
        tf,
        kline: { t: k.t, o: num(k.o), h: num(k.h), l: num(k.l), c: num(k.c), v: num(k.v), x: k.x, cut: k.L },
      };
    }
    if (d.e === "24hrMiniTicker") {
      const t = d as unknown as { E: number; s: string; c: string; o: string; h: string; l: string; q: string };
      return {
        kind: "ticker",
        sym: t.s.toLowerCase(),
        eventTime: t.E,
        ticker: { last: num(t.c), ref: opt(t.o), high: opt(t.h), low: opt(t.l), quoteVolume: opt(t.q) },
      };
    }
    return { kind: "other" };
  },
};

/** "BTC/USDT" -> "btcusdt" (Binance stream naming). */
export const binanceSymbol = (symbol: string): string => symbol.replace("/", "").toLowerCase();

// ---- Bybit v5 (spot and linear perpetuals) -------------------------------------------------

const BYBIT_INTERVAL: Record<Timeframe, string> = { "1m": "1", "5m": "5", "15m": "15", "1h": "60", "4h": "240", "1d": "D" };
const BYBIT_TF: Record<string, Timeframe> = Object.fromEntries(Object.entries(BYBIT_INTERVAL).map(([k, v]) => [v, k as Timeframe]));

function bybit(category: "spot" | "linear"): Protocol {
  return {
    id: `bybit-${category}`,
    url: (base) => `${base}/v5/public/${category}`,
    streamsInUrl: false,
    // Spot accepts at most 10 topics per subscribe request.
    subscribe: (streams, id) => chunk(streams, 10).map((args, k) => JSON.stringify({ op: "subscribe", args, req_id: String(id + k) })),
    unsubscribe: (streams, id) => chunk(streams, 10).map((args, k) => JSON.stringify({ op: "unsubscribe", args, req_id: String(id + k) })),
    heartbeat: { everyMs: 20_000, message: JSON.stringify({ op: "ping" }) },
    controlSpacingMs: 100,
    chartStreams: (sym, tf) => [`publicTrade.${sym}`, `kline.${BYBIT_INTERVAL[tf]}.${sym}`],
    tickerStream: (sym) => `tickers.${sym}`,
    parse(raw) {
      const m = JSON.parse(raw) as { topic?: string; ts?: number; data?: unknown };
      const topic = m.topic;
      if (!topic || m.data === undefined) return { kind: "other" };
      const ts = m.ts ?? 0;
      if (topic.startsWith("publicTrade.")) {
        const rows = m.data as { T: number; p: string; v: string }[];
        return {
          kind: "trades",
          sym: topic.slice(12),
          eventTime: ts,
          trades: rows.map((r) => ({ p: num(r.p), q: num(r.v), seq: r.T, T: r.T })),
        };
      }
      if (topic.startsWith("kline.")) {
        const [, interval, sym] = topic.split(".");
        const tf = BYBIT_TF[interval ?? ""];
        const k = (m.data as { start: number; open: string; high: string; low: string; close: string; volume: string; confirm: boolean; timestamp: number }[]).at(-1);
        if (!tf || !k || !sym) return { kind: "other" };
        return {
          kind: "kline",
          sym,
          eventTime: ts,
          tf,
          // `timestamp` is the time of the last match included in this kline.
          kline: { t: k.start, o: num(k.open), h: num(k.high), l: num(k.low), c: num(k.close), v: num(k.volume), x: k.confirm, cut: k.timestamp },
        };
      }
      if (topic.startsWith("tickers.") && category === "spot") {
        const t = m.data as { symbol: string; lastPrice: string; prevPrice24h: string; highPrice24h: string; lowPrice24h: string; turnover24h: string };
        return {
          kind: "ticker",
          sym: t.symbol,
          eventTime: ts,
          ticker: { last: num(t.lastPrice), ref: opt(t.prevPrice24h), high: opt(t.highPrice24h), low: opt(t.lowPrice24h), quoteVolume: opt(t.turnover24h) },
        };
      }
      return { kind: "other" };
    },
  };
}

export const bybitSpot = bybit("spot");
export const bybitLinear = bybit("linear");

/** "BTC/USDT" or "BTC/USDT:USDT" -> "BTCUSDT" (Bybit topic naming). */
export const bybitSymbol = (symbol: string): string => (symbol.split(":")[0] ?? symbol).replace("/", "");

// ---- routing ------------------------------------------------------------------------------

export interface DirectRoute {
  protocol: Protocol;
  /** Venue-native symbol used in stream names and payloads. */
  sym: string;
  /** Whether the venue publishes empty buckets as flat bars (so gaps should be filled). */
  fillGaps: boolean;
}

/** Browser-direct route for an instrument, or null when it needs the backend relay. */
export function directRoute(venue: string, symbol: string, marketType: string): DirectRoute | null {
  if (venue === "binance" && marketType === "spot") return { protocol: binance, sym: binanceSymbol(symbol), fillGaps: true };
  if (venue === "bybit" && marketType === "spot") return { protocol: bybitSpot, sym: bybitSymbol(symbol), fillGaps: true };
  if (venue === "bybit" && marketType === "perp") return { protocol: bybitLinear, sym: bybitSymbol(symbol), fillGaps: true };
  return null;
}

export const PROTOCOLS: Protocol[] = [binance, bybitSpot, bybitLinear];
