"use client";

import Link from "next/link";
import { PUBLIC_MODE } from "@/lib/config";
import { ACTIVE_MARKETS, marketTypeLabel, tradingPath } from "@/lib/markets";
import { timeLabel } from "@/lib/phase12";
import { useResource } from "@/lib/use-resource";

type Quote = { last: number; change_pct: number | null; ts: number; delayed: boolean };
type LastClose = { price: number; ts: number; timeframe: string };
type QuoteSnapshot = { quotes: Record<string, Quote>; last_closes?: Record<string, LastClose> };

const allIds = ACTIVE_MARKETS.map(market => `${market.venue}:${market.symbol}`).join(",");
const demo = PUBLIC_MODE === "demo";

export function MarketQuotes({ marketId, headingLevel = 2 }: { marketId?: string; headingLevel?: 2 | 3 }) {
  const markets = marketId ? ACTIVE_MARKETS.filter(market => market.id === marketId) : ACTIVE_MARKETS;
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const ids = demo || !marketId ? allIds : markets.map(market => `${market.venue}:${market.symbol}`).join(",");
  const result = useResource<QuoteSnapshot>(`/api/v1/quotes?${new URLSearchParams({ ids })}`, 30_000);
  const { data, error } = result;
  const missing = markets.some(market => !data?.quotes?.[`${market.venue}:${market.symbol}`]);

  return (
    <>
      <div className="market-cards">
        {markets.map(market => {
          const key = `${market.venue}:${market.symbol}`;
          const quote = data?.quotes?.[key];
          const close = data?.last_closes?.[key];
          const value = quote?.last ?? close?.price;
          const change = quote?.change_pct;
          const timestamp = quote?.ts ?? close?.ts;
          const source = demo ? "Demo snapshot" : quote ? error ? "Last received quote" : quote.delayed ? "Delayed quote" : "Exchange quote" :
            close ? `Stored ${close.timeframe} close` : null;
          return (
            <article className="panel market-card" key={key}>
              <div className="market-card-header">
                <div>
                  <Heading>{marketId ? "Latest quote" : <Link href={`/atlas/${market.id}`}>{market.name}</Link>}</Heading>
                  <p>{marketTypeLabel(market)}</p>
                </div>
                <span>{market.symbol.split("/")[0]}</span>
              </div>
              <div className="market-card-value">
                {value == null ? <span>{data || error ? "Quote unavailable" : "Checking quote…"}</span> :
                  <><strong>{value.toLocaleString("en-US", { maximumFractionDigits: 4 })}</strong> <small>USDT</small></>}
              </div>
              <div className="market-card-meta">
                {change != null && <span className="market-change" data-dir={change >= 0 ? "up" : "down"}>
                  {change >= 0 ? "+" : ""}{change.toFixed(2)}% <small>24h</small>
                </span>}
                {source && <span>{source}{timestamp ? ` · ${timeLabel(timestamp)}` : ""}</span>}
              </div>
              <Link className="market-chart-link" href={tradingPath(market)}>Open chart<span className="sr-only"> for {market.name}</span><span aria-hidden="true">↗</span></Link>
            </article>
          );
        })}
      </div>
      {(error || (data && missing)) && <div className="market-feed-notice" role="status">
        <p>{error ? "The quote service could not be refreshed." : "Some exchange quotes are temporarily unavailable."}</p>
        <button type="button" className="button mini-btn" onClick={result.retry}>Retry quotes</button>
      </div>}
    </>
  );
}
