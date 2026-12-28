import type { Ticker } from "./types";

type ExchangeQuote = { last: number; change_pct: number | null; ts: number; delayed: boolean };
type StoredClose = { price: number; ts: number; timeframe: string };
export type QuoteSnapshot = {
  quotes: Record<string, ExchangeQuote>;
  errors?: Record<string, string>;
  fetched_at?: number;
  last_closes?: Record<string, StoredClose>;
};

type MarketQuote = {
  last: number;
  change: number | null;
  timestamp: number;
  source: string;
  stored?: true;
};

/** Select price, change and provenance together. Never combine a close with a ticker's change. */
export function displayQuote(snapshot: QuoteSnapshot | undefined, key: string, venue: string,
  ticker: Ticker | undefined, demo: boolean, requestFailed: boolean): MarketQuote | undefined {
  const failed = requestFailed || Boolean(snapshot?.errors?.[venue]);
  const quote = snapshot?.quotes?.[key];
  const close = snapshot?.last_closes?.[key];
  const sourceFor = (timestamp: number, delayed: boolean) => {
    if (demo) return "Demo snapshot";
    if (delayed) return "Delayed quote";
    const age = (snapshot?.fetched_at ?? timestamp) - timestamp;
    return failed || age > 30_000 ? "Last received quote" : "Exchange quote";
  };
  if (demo) ticker = undefined;
  if (ticker && ticker.eventTime >= (quote?.ts ?? 0) && ticker.eventTime >= (close?.ts ?? 0)) {
    return {
      last: ticker.last,
      change: ticker.ref ? (ticker.last / ticker.ref - 1) * 100 : null,
      timestamp: ticker.eventTime,
      source: sourceFor(ticker.eventTime, ticker.delayed),
    };
  }
  if (quote) {
    return {
      last: quote.last, change: quote.change_pct, timestamp: quote.ts,
      source: sourceFor(quote.ts, quote.delayed),
    };
  }
  if (close) {
    return { last: close.price, change: null, timestamp: close.ts, source: `Stored ${close.timeframe} close`, stored: true };
  }
}
