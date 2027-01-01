"use client";

import SpotlightCard from "./react-bits/SpotlightCard";
import { useMemo } from "react";
import { AnimatedPrice } from "@/components/AnimatedPrice";
import { IntentLink } from "@/components/IntentLink";
import { PUBLIC_MODE } from "@/lib/config";
import { ACTIVE_MARKETS, CHART_MARKETS, marketTypeLabel, tradingPath } from "@/lib/markets";
import { quoteLabel } from "@/lib/market/quote-display";
import { useMarketQuotes } from "@/lib/market/use-market-quotes";
import { useResource } from "@/lib/use-resource";

const demo = PUBLIC_MODE === "demo";

export function MarketQuotes({ marketId, headingLevel = 2 }: { marketId?: string; headingLevel?: 2 | 3 }) {
  const markets = useMemo(() => marketId ? CHART_MARKETS.filter(market => market.id === marketId) : ACTIVE_MARKETS, [marketId]);
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const feed = useResource<{ venues: string[] }>(demo ? null : "/api/v1/evidence/live-venues", 60_000);
  const result = useMarketQuotes(markets, feed.data?.venues);
  const { data, error, quoteFor } = result;
  const missing = markets.some(market => {
    const quote = quoteFor(market);
    return !quote || quote.stored || (error && !quote.current);
  });

  return (
    <>
      <div className="market-cards">
        {markets.map(market => {
          const key = `${market.venue}:${market.symbol}`;
          const quote = quoteFor(market);
          const change = quote?.change;
          return (
            <SpotlightCard role="article" className="panel market-card" key={key}
              spotlightColor="var(--workspace-accent)" intensity={0.12} borderGlow={0.45}
              spotlightSize={310} proximity={24} smoothing={0.24} flare={false}>
              <div className="market-card-header">
                <div>
                  <Heading>{marketId ? "Latest quote" : <IntentLink href={`/atlas/${market.id}`}>{market.name}</IntentLink>}</Heading>
                  <p>{marketTypeLabel(market)}</p>
                </div>
                <span aria-hidden="true">{market.symbol.split("/")[0]}</span>
              </div>
              <div className="market-card-value">
                {quote ? <><strong><AnimatedPrice value={quote.last} animate={!!quote.current} /></strong> <small>USDT</small></> :
                  <span className={data || error ? undefined : "skeleton quote-placeholder"}>{data || error ? "Quote unavailable" : "Checking quote…"}</span>}
              </div>
              <div className="market-card-meta">
                {change == null && <span className="quote-unknown">24h unavailable</span>}
                {change != null && <span className="market-change" data-dir={change >= 0 ? "up" : "down"}>
                  {change >= 0 ? "+" : ""}{change.toFixed(2)}% <small>24h</small>
                </span>}
                {quote && <span>{quoteLabel(quote)}</span>}
              </div>
              <IntentLink className="market-chart-link" href={tradingPath(market)}>Open chart<span className="sr-only"> for {market.name}</span></IntentLink>
            </SpotlightCard>
          );
        })}
      </div>
      {(error || data) && missing && <div className="market-feed-notice" role="status">
        <p>{error ? "The quote service could not be refreshed." : "Some exchange quotes are temporarily unavailable."}</p>
        <button type="button" className="button mini-btn" onClick={result.retry}>Retry quotes</button>
      </div>}
    </>
  );
}
