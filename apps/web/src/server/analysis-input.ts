import { activeMarket } from "@/lib/markets";
import type { Bar } from "@insightaxis/indicators";
import type { Instrument, MacroInput } from "@insightaxis/agent";

/** Server-side helpers that turn API responses into the agent's inputs. Pure, so they can be tested without a network. */

export const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

const MS: Record<Timeframe, number> = {
  "1m": 60_000,
  "3m": 180_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "2h": 7_200_000,
  "4h": 14_400_000,
  "6h": 21_600_000,
  "12h": 43_200_000,
  "1d": 86_400_000,
};

export const timeframeMs = (tf: Timeframe): number => MS[tf];

/** One higher timeframe: 4h above 15 minutes and under, 1d above that, none for 1d. */
export function higherTimeframe(tf: Timeframe): Timeframe | null {
  if (tf === "1d") return null;
  return MS[tf] <= MS["15m"] ? "4h" : MS[tf] <= MS["6h"] ? "1d" : null;
}

export interface AnalyzeRequest {
  venue: string;
  symbol: string;
  timeframe: Timeframe;
}

const SYMBOL = /^\^?[A-Z0-9][A-Z0-9./:=_\-&]{0,39}$/;
const VENUE = /^[a-z0-9]{2,20}$/;

export function parseRequest(raw: unknown): AnalyzeRequest | string {
  if (!raw || typeof raw !== "object") return "The request must be a JSON object.";
  const { venue, symbol, timeframe } = raw as Record<string, unknown>;
  if (typeof venue !== "string" || !VENUE.test(venue)) return "venue is not valid.";
  if (typeof symbol !== "string" || !SYMBOL.test(symbol)) return "symbol is not valid.";
  if (typeof timeframe !== "string" || !(TIMEFRAMES as readonly string[]).includes(timeframe)) return "timeframe is not valid.";
  if (!activeMarket(venue, symbol)) return "Choose BTC, ETH, gold, or silver.";
  return { venue, symbol, timeframe: timeframe as Timeframe };
}

export interface CandlesPayload {
  ts: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  bv?: (number | null)[];
  is_closed: boolean[];
}

export interface CandlesResponse {
  source?: string;
  instrument: {
    venue: string;
    symbol: string;
    asset_class: string;
    market_type: string;
    delayed: boolean;
    transport: string;
    price_precision: number | null;
  };
  delayed: boolean;
  stale?: boolean;
  verdict_block?: string;
  receipt_sha256?: string;
  columns: CandlesPayload | null;
}

/** Closed bars, oldest first, plus the price of the forming bar when there is one. */
export function toBars(p: CandlesPayload, validate = false): { bars: Bar[]; forming: number | null } {
  const bars: Bar[] = [];
  let forming: number | null = null;
  let previous = -1;
  for (let i = 0; i < p.ts.length; i++) {
    const { t, o, h, l, c, v } = { t: p.ts[i]!, o: p.o[i]!, h: p.h[i]!, l: p.l[i]!, c: p.c[i]!, v: p.v[i]! };
    const closed = p.is_closed[i];
    if (validate && (!Number.isSafeInteger(t) || t <= previous || ![o, h, l, c, v].every(Number.isFinite) ||
      l <= 0 || v < 0 || l > Math.min(o, c) || h < Math.max(o, c) ||
      (closed !== true && !(closed === false && i === p.ts.length - 1)))) {
      throw new Error("Invalid candle");
    }
    previous = t;
    if (closed !== true) {
      forming = c;
      continue;
    }
    const b: Bar = { t, o, h, l, c, v, closed };
    const bv = p.bv?.[i];
    if (typeof bv === "number" && Number.isFinite(bv) && (!validate || (bv >= 0 && bv <= v))) b.bv = bv;
    bars.push(b);
  }
  return { bars, forming };
}

/** Decimal places for prices when the venue does not say. */
export function defaultPrecision(price: number): number {
  return price >= 1000 ? 2 : price >= 1 ? 4 : 6;
}

export function toInstrument(r: CandlesResponse, lastPrice: number): Instrument {
  const i = r.instrument;
  return {
    symbol: i.symbol,
    venue: i.venue,
    assetClass: i.asset_class,
    marketType: i.market_type,
    delayed: Boolean(i.delayed || r.delayed),
    precision: i.price_precision ?? defaultPrecision(lastPrice),
    transport: i.transport,
  };
}

/** Binance spot is the one place with a taker split and a public depth feed. */
export const isBinanceSpot = (i: Instrument): boolean => i.venue === "binance" && i.marketType === "spot";

export const MACRO_IDS: { id: string; label: string; quote: string }[] = [
  { id: "spx", label: "SPDR S&P 500 ETF xStock (SPYX/USDT)", quote: "gate:SPYX/USDT" },
];

export function toMacro(res: { quotes?: Record<string, { last: number; change_pct: number | null; delayed: boolean }> }): MacroInput | null {
  const out: MacroInput["quotes"] = [];
  for (const m of MACRO_IDS) {
    const q = res.quotes?.[m.quote];
    if (q && Number.isFinite(q.last)) out.push({ id: m.id, label: m.label, last: q.last, changePct: q.change_pct ?? null, delayed: q.delayed });
  }
  return out.length ? { quotes: out } : null;
}

/** Binance stream name for a unified symbol: BTC/USDT -> btcusdt. */
export const binanceStreamSymbol = (symbol: string): string => symbol.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
