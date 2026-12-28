"use client";

import { useEffect, useState } from "react";
import { PUBLIC_LIVE, PUBLIC_MODE } from "@/lib/config";
import { ACTIVE_MARKETS, CHART_MARKETS, type ActiveMarket } from "@/lib/markets";
import { useResource } from "@/lib/use-resource";
import { getMarketClient, useMarketStore } from "./client";
import { instrumentKey } from "./types";

import { displayQuote, type QuoteSnapshot } from "./quote-display";

// Only the six public quotes are shared across pages. Always revalidate on mount.
let recent: QuoteSnapshot | undefined;
const demo = PUBLIC_MODE === "demo";
const marketKey = (market: Pick<ActiveMarket, "venue" | "symbol">) => instrumentKey(market.venue, market.symbol);

export function useMarketQuotes(markets: readonly ActiveMarket[], venues?: readonly string[]) {
  const ids = (PUBLIC_LIVE ? CHART_MARKETS : demo ? ACTIVE_MARKETS : markets).map(marketKey).join(",");
  const snapshot = useResource<QuoteSnapshot>(`/api/v1/quotes?${new URLSearchParams({ ids })}`, PUBLIC_LIVE ? 5_000 : 30_000);
  const [initial] = useState(() => PUBLIC_LIVE && recent?.fetched_at &&
    Math.abs(Date.now() - recent.fetched_at) < 5000 ? recent : undefined);
  useEffect(() => {
    if (PUBLIC_LIVE && snapshot.data) recent = snapshot.data;
  }, [snapshot.data]);
  const data = snapshot.data ?? initial;
  const tickers = useMarketStore(state => state.tickers);
  const enabledVenues = venues?.join(",") ?? "";

  useEffect(() => {
    if (demo || !enabledVenues) return;
    const venues = enabledVenues.split(",");
    const enabled = markets.filter(market => venues.includes(market.venue));
    if (enabled.length) return getMarketClient().watchTickers(enabled);
  }, [markets, enabledVenues]);

  function quoteFor(market: Pick<ActiveMarket, "venue" | "symbol">) {
    const key = marketKey(market);
    return displayQuote(data, key, market.venue,
      venues?.includes(market.venue) ? tickers[key] : undefined, demo && !PUBLIC_LIVE, Boolean(snapshot.error));
  }

  return { ...snapshot, data, quoteFor };
}
