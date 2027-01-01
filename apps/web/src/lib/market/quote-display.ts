import type { Ticker } from "./types";

type ExchangeQuote = { last: number; ref?: number | null; change_pct: number | null; ts: number; delayed: boolean };
type StoredClose = { price: number; ts: number; timeframe: string };
export type QuoteSnapshot = {
  quotes: Record<string, ExchangeQuote>;
  errors?: Record<string, string>;
  fetched_at?: number;
  last_closes?: Record<string, StoredClose>;
};

export type MarketQuote = {
  last: number;
  ref?: number | null;
  change: number | null;
  timestamp: number;
  source: string;
  current?: boolean;
  stored?: true;
};

/** Select price, change and provenance together. Never combine a close with a ticker's change. */
export function displayQuote(snapshot: QuoteSnapshot | undefined, key: string, venue: string,
  ticker: Ticker | undefined, demo: boolean, requestFailed: boolean, now = 0): MarketQuote | undefined {
  const failed = requestFailed || Boolean(snapshot?.errors?.[venue]);
  const quote = snapshot?.quotes?.[key];
  const close = snapshot?.last_closes?.[key];
  const sourceFor = (timestamp: number, delayed: boolean, streaming = false) => {
    if (demo) return "Demo snapshot";
    if (delayed) return "Delayed quote";
    const age = (Math.max(snapshot?.fetched_at ?? 0, now) || timestamp) - timestamp;
    return (!streaming && failed) || Math.abs(age) > 30_000 ? "Last received quote" : "Exchange quote";
  };
  if (demo) ticker = undefined;
  if (ticker && ticker.eventTime >= (quote?.ts ?? 0) && ticker.eventTime >= (close?.ts ?? 0)) {
    const source = sourceFor(ticker.eventTime, ticker.delayed, true);
    return {
      last: ticker.last,
      ref: ticker.ref,
      change: ticker.ref ? (ticker.last / ticker.ref - 1) * 100 : null,
      timestamp: ticker.eventTime,
      source, current: source === "Exchange quote",
    };
  }
  if (quote) {
    const source = sourceFor(quote.ts, quote.delayed);
    return {
      last: quote.last, ref: quote.ref, change: quote.change_pct, timestamp: quote.ts,
      source, current: source === "Exchange quote",
    };
  }
  if (close) {
    return { last: close.price, change: null, timestamp: close.ts, source: `Stored ${close.timeframe} close`, stored: true };
  }
}

/** Keep the selected price and 24h change on the chart's latest trade. */
export function chartQuote(quote: MarketQuote | undefined, last: number, timestamp: number): MarketQuote {
  const ref = quote?.current ? quote.ref : null;
  const change = ref && ref > 0 ? (last / ref - 1) * 100 : quote?.current && quote.last === last ? quote.change : null;
  return { last, change, timestamp, source: "Chart price", current: true };
}

export function quoteLabel(quote: MarketQuote): string {
  const time = new Date(quote.timestamp).toISOString();
  if (quote.current) return `Binance · ${time.slice(11, 19)} UTC`;
  return `${quote.source} · ${time.slice(0, 10)} ${time.slice(11, 19)} UTC`;
}
