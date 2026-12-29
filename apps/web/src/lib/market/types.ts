import type { Bar, Column, IndicatorMeta, IndicatorSpec } from "@insightaxis/indicators";
import type { EwEvent, EwState } from "@insightaxis/ew-engine";
import type { PatternEvent } from "@insightaxis/patterns";
import type { BookReading } from "./book";
import type { VolumeBin } from "./volume-profile";

export type { Bar };

export const TIMEFRAMES = ["1m","3m","5m","15m","30m","1h","2h","4h","6h","12h","1d"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

const MIN = 60_000;
export const TF_MS: Record<Timeframe, number> = {
  "1m": MIN,
  "3m": 3 * MIN,
  "30m": 30 * MIN,
  "2h": 120 * MIN,
  "6h": 360 * MIN,
  "12h": 720 * MIN,
  "5m": 5 * MIN,
  "15m": 15 * MIN,
  "1h": 60 * MIN,
  "4h": 240 * MIN,
  "1d": 1440 * MIN,
};

/** How live bars reach the chart. */
export type Transport = "direct" | "relay" | "poll";

/** Instrument metadata as served by the API (`/api/v1/instrument`, search, candles). */
export interface Instrument {
  venue: string;
  symbol: string;
  name: string;
  asset_class: "crypto" | "equity" | "etf" | "fund" | "forex" | "commodity" | "index" | "other";
  market_type: "spot" | "perp" | "future" | "cash";
  base: string;
  quote: string;
  exchange: string;
  delayed: boolean;
  transport: Transport;
  timeframes: string[];
  price_precision?: number | null;
  currency?: string | null;
  timezone?: string | null;
}

export interface StreamRef {
  venue: string;
  /** Unified symbol, e.g. "BTC/USDT", "BTC/USDT:USDT", "AAPL", "EURUSD=X". */
  symbol: string;
  tf: Timeframe;
}

export const streamKey = (r: StreamRef): string => `${r.venue}:${r.symbol}:${r.tf}`;
export const instrumentKey = (venue: string, symbol: string): string => `${venue}:${symbol}`;

/** State of one connection (an exchange socket or the backend relay). */
export type FeedState = "idle" | "connecting" | "live" | "stale" | "reconnecting" | "offline";

export interface FeedStatus {
  /** "binance", "bybit-spot", "bybit-linear" or "relay". */
  id: string;
  transport: Transport | "relay";
  state: FeedState;
  url: string;
  lastMessageAt: number | null;
  connectedAt: number | null;
  reconnects: number;
  lastError: string | null;
  /** Receipt time minus exchange event time, median of recent messages, clock-corrected when known. */
  exchToBrowserMs: number | null;
}

/** Freshness of one charted stream: what the badge shows. */
export interface StreamStatus {
  key: string;
  transport: Transport;
  /** live: updating. stale: no update for a while. closed: market closed. error: failing. */
  state: "loading" | "waiting" | "live" | "polling" | "stale" | "closed" | "reconnecting" | "error";
  delayed: boolean;
  /** Last time a bar update for this stream reached the browser. */
  cachedAt?: number | null;
  lastUpdateAt: number | null;
  /** Exchange/event timestamp of the newest data, when the source provides one. */
  dataTime: number | null;
  detail: string;
}

export interface ClockStatus {
  /** API server clock minus browser clock, ms. */
  serverOffsetMs: number | null;
  rttMs: number | null;
  /** Exchange clock minus browser clock, per venue, ms. */
  venueOffsetMs: Record<string, number>;
  measuredAt: number | null;
}

export interface Ticker {
  /** instrumentKey(venue, symbol) */
  key: string;
  last: number;
  /** Change reference: 24 h ago (crypto) or previous close (securities). */
  ref: number | null;
  high: number | null;
  low: number | null;
  quoteVolume: number | null;
  eventTime: number;
  delayed: boolean;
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

export interface WatchRef {
  venue: string;
  symbol: string;
  marketType: Instrument["market_type"];
}

export type ToWorker =
  | { type: "configure"; apiUrl: string; wsUrls: Record<string, string> }
  | { type: "open"; ref: StreamRef; specs: IndicatorSpec[]; historyBars: number }
  | { type: "refresh-snapshot"; key: string }
  | { type: "volume-profile"; key: string; range: { from: number; to: number } | null }
  | { type: "close"; key: string }
  | { type: "load-older"; key: string; bars: number }
  | { type: "set-specs"; key: string; specs: IndicatorSpec[] }
  | { type: "tickers"; items: WatchRef[] };

export type FromWorker =
  | {
      type: "snapshot";
      key: string;
      meta: IndicatorMeta[];
      columns: Column[];
      bars: SnapshotBars;
      ind: Float64Array[];
      instrument: Instrument;
      source: string;
      delayed: boolean;
      hasMore: boolean;
      stale: boolean;
      fetchedAt: number;
      /** Bars added at the start since the previous snapshot (0 for a fresh load). */
      prepended: number;
      /** True when only the indicator set changed: the chart keeps the bars on screen. */
      keepView?: boolean;
      /** Every structure and pattern event over the closed bars of this snapshot. */
      patterns: PatternEvent[];
      /** Elliott Wave candidates (latest snapshot per degree and invalidations) for the closed bars of this snapshot. */
      ew: EwState;
    }
  | {
      type: "ew";
      key: string;
      /** New snapshots and invalidations from newly closed bars. With `state`, replace everything with it. */
      events: EwEvent[];
      state: EwState | null;
    }
  | {
      type: "patterns";
      key: string;
      /** Events that became known on newly closed bars. When `reset` is true they replace everything (a venue corrected the last bar). */
      events: PatternEvent[];
      reset: boolean;
    }
  | {
      type: "updates";
      key: string;
      updates: BarUpdate[];
      recvAt: number;
      exchTs: number | null;
      /** True for messages buffered while history loaded and replayed afterwards (not live latency). */
      replay: boolean;
    }
  | { type: "book"; key: string; reading: BookReading; at: number }
  | { type: "volume-profile"; key: string; range: { from: number; to: number }; supported: boolean; bins: VolumeBin[] }
  | { type: "tickers"; tickers: Ticker[] }
  | { type: "feed"; status: FeedStatus }
  | { type: "stream-status"; status: StreamStatus }
  | { type: "clock"; status: ClockStatus }
  | { type: "older-done"; key: string; added: number; hasMore: boolean; error?: string }
  | { type: "history-error"; key: string; message: string; retryInMs: number };

/** Epoch milliseconds with sub-ms precision; comparable between the worker and the page. */
export const epochNow = (): number => performance.timeOrigin + performance.now();
