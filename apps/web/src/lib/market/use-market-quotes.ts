"use client";

import { useEffect } from "react";
import { PUBLIC_MODE } from "@/lib/config";
import { ACTIVE_MARKETS, type ActiveMarket } from "@/lib/markets";
import { useResource } from "@/lib/use-resource";
import { getMarketClient, useMarketStore } from "./client";
import { instrumentKey } from "./types";

type ExchangeQuote = { last: number; change_pct: number | null; ts: number; delayed: boolean };
type StoredClose = { price: number; ts: number; timeframe: string };
type QuoteSnapshot = {
  quotes: Record<string, ExchangeQuote>;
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

const demo = PUBLIC_MODE === "demo";
const marketKey = (market: Pick<ActiveMarket, "venue" | "symbol">) => instrumentKey(market.venue, market.symbol);

export function useMarketQuotes(markets: readonly ActiveMarket[], venues?: readonly string[]) {
  const ids = (demo ? ACTIVE_MARKETS : markets).map(marketKey).join(",");
  const snapshot = useResource<QuoteSnapshot>(`/api/v1/quotes?${new URLSearchParams({ ids })}`, 30_000);
  const tickers = useMarketStore(state => state.tickers);
  const enabledVenues = venues?.join(",") ?? "";

  useEffect(() => {
    if (demo || !enabledVenues) return;
    const venues = enabledVenues.split(",");
    const enabled = markets.filter(market => venues.includes(market.venue));
    if (enabled.length) return getMarketClient().watchTickers(enabled);
  }, [markets, enabledVenues]);

  function quoteFor(market: Pick<ActiveMarket, "venue" | "symbol">): MarketQuote | undefined {
    const key = marketKey(market);
    const quote = snapshot.data?.quotes?.[key];
    const ticker = !demo && venues?.includes(market.venue) ? tickers[key] : undefined;
    const close = snapshot.data?.last_closes?.[key];
    if (ticker && ticker.eventTime >= (quote?.ts ?? 0) && ticker.eventTime >= (close?.ts ?? 0)) {
      return {
        last: ticker.last,
        change: ticker.ref ? (ticker.last / ticker.ref - 1) * 100 : null,
        timestamp: ticker.eventTime,
        source: ticker.delayed ? "Delayed quote" :
          snapshot.error || (snapshot.data?.fetched_at ?? 0) - ticker.eventTime > 30_000 ? "Last received quote" : "Exchange quote",
      };
    }
    if (quote) {
      return {
        last: quote.last, change: quote.change_pct, timestamp: quote.ts,
        source: demo ? "Demo snapshot" : snapshot.error ? "Last received quote" : quote.delayed ? "Delayed quote" : "Exchange quote",
      };
    }
    if (close) {
      return { last: close.price, change: null, timestamp: close.ts, source: `Stored ${close.timeframe} close`, stored: true };
    }
  }

  return { ...snapshot, quoteFor };
}
