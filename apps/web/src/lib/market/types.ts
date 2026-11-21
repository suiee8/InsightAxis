import type { Bar, Column, IndicatorMeta, IndicatorSpec } from "@insightaxis/indicators";

export type { Bar };

export const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

const MIN = 60_000;
export const TF_MS: Record<Timeframe, number> = {
  "1m": MIN,
  "5m": 5 * MIN,
  "15m": 15 * MIN,
  "1h": 60 * MIN,
  "4h": 240 * MIN,
  "1d": 1440 * MIN,
};

export type Venue = "binance";

export interface StreamRef {
  venue: Venue;
  /** Unified symbol, e.g. "BTC/USDT". */
  symbol: string;
  tf: Timeframe;
}

export const streamKey = (r: StreamRef): string => `${r.venue}:${r.symbol}:${r.tf}`;

export type FeedState = "idle" | "connecting" | "live" | "stale" | "reconnecting" | "offline";

export interface FeedStatus {
  venue: Venue;
  /** "direct": browser to exchange WebSocket. "relay": backend fan-out fallback (Phase 2). */
  transport: "direct" | "relay";
  state: FeedState;
  url: string;
  lastMessageAt: number | null;
  connectedAt: number | null;
  reconnects: number;
  lastError: string | null;
  /** Receipt time minus exchange event time, median of recent messages (includes clock offset). */
  exchToBrowserMs: number | null;
}

export interface Ticker {
  symbol: string;
  last: number;
  open: number;
  high: number;
  low: number;
  baseVolume: number;
  quoteVolume: number;
  eventTime: number;
}

export interface BarUpdate {
  bar: Bar;
  /** Indicator values in `IndicatorBank.columns` order (NaN while warming up). */
  ind: number[];
}

export interface SnapshotBars {
  t: Float64Array;
  o: Float64Array;
  h: Float64Array;
  l: Float64Array;
  c: Float64Array;
  v: Float64Array;
  closed: Uint8Array;
}

export type ToWorker =
  | { type: "configure"; apiUrl: string; binanceWsUrl: string }
  | { type: "open"; ref: StreamRef; specs: IndicatorSpec[]; historyLimit: number }
  | { type: "close"; key: string }
  | { type: "tickers"; symbols: string[] };

export type FromWorker =
  | {
      type: "snapshot";
      key: string;
      meta: IndicatorMeta[];
      columns: Column[];
      bars: SnapshotBars;
      ind: Float64Array[];
      source: string;
      delayed: boolean;
      fetchedAt: number;
    }
  | {
      type: "updates";
      key: string;
      updates: BarUpdate[];
      recvAt: number;
      exchTs: number;
      /** True for messages buffered while history loaded and replayed afterwards (not live latency). */
      replay: boolean;
    }
  | { type: "tickers"; tickers: Ticker[] }
  | { type: "feed"; status: FeedStatus }
  | { type: "history-error"; key: string; message: string; retryInMs: number };

/** Epoch milliseconds with sub-ms precision; comparable between the worker and the page. */
export const epochNow = (): number => performance.timeOrigin + performance.now();
