"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { EdgeStatusLabel } from "@/components/EdgeStatus";
import { DEFAULT_WATCHLIST, useDashboard, watchKey, type WatchItem } from "@/lib/dashboard-store";
import { useLiveQuote } from "@/lib/live-quote";
import { ACTIVE_MARKETS, marketTypeLabel, tradingPath } from "@/lib/markets";
import { getMarketClient, useMarketStore } from "@/lib/market/client";
import { streamKey } from "@/lib/market/types";
import { useResource } from "@/lib/use-resource";
import { StreamBadge } from "./FeedBadge";
import { LiveOff } from "./LiveOff";

const ChartWorkspace = dynamic(() => import("./ChartWorkspace").then(m => m.ChartWorkspace), {
  ssr: false,
  loading: () => <ChartMessage>Preparing the chart…</ChartMessage>,
});

const VerdictPanel = dynamic(() => import("./VerdictPanel").then(m => m.VerdictPanel), {
  ssr: false,
  loading: () => <p role="status">Loading analyst verdict…</p>,
});

const price = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 4 });
const percent = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;

function ChartMessage({ children }: { children: React.ReactNode }) {
  return <section className="panel chart-panel chart-message" aria-label="Trading chart">{children}</section>;
}

function Quote({ live }: { live: boolean }) {
  const selected = useDashboard(s => s.selected);
  const tf = useDashboard(s => s.tf);
  const key = streamKey({ venue: selected.venue, symbol: selected.symbol, tf });
  const candlePrice = useLiveQuote(s => s.key === key ? s.last : null);
  const ticker = useMarketStore(s => s.tickers[watchKey(selected)]);
  const last = live ? ticker?.last ?? candlePrice : null;
  const change = ticker?.ref && last != null ? ((last - ticker.ref) / ticker.ref) * 100 : null;
  return (
    <div className="trading-quote">
      {last != null && <>
        <strong>{price(last)} <small>USDT</small></strong>
        {change != null && <span className="market-change" data-dir={change >= 0 ? "up" : "down"}>{percent(change)} <small>24h</small></span>}
      </>}
      {live && <StreamBadge streamKey={key} venue={selected.venue} />}
    </div>
  );
}

function Markets({ venues, onSelect }: { venues?: string[]; onSelect(item: WatchItem): void }) {
  const selected = useDashboard(s => s.selected);
  const tickers = useMarketStore(s => s.tickers);
  useEffect(() => {
    if (!venues?.length) return;
    const client = getMarketClient();
    client.setTickers(DEFAULT_WATCHLIST.filter(w => venues.includes(w.venue)));
    return () => client.setTickers([]);
  }, [venues]);

  return (
    <aside className="panel trading-markets" aria-labelledby="watch-title">
      <div className="panel-head"><h2 id="watch-title">Watchlist</h2></div>
      <ul className="wl-list">
        {DEFAULT_WATCHLIST.map(item => {
          const key = watchKey(item);
          const ticker = venues?.includes(item.venue) ? tickers[key] : undefined;
          return <li key={key}>
            <button type="button" className="wl-item" data-venue={item.venue} data-symbol={item.symbol}
              aria-pressed={key === watchKey(selected)} onClick={() => onSelect(item)}>
              <span>{item.name}</span>
              {ticker && <span className="wl-last">{price(ticker.last)}</span>}
              <small className="wl-name">{item.marketType === "perp" ? "Perpetual" : "Spot"}</small>
            </button>
          </li>;
        })}
      </ul>
    </aside>
  );
}

export function Dashboard() {
  const params = useSearchParams();
  const market = ACTIVE_MARKETS.find(item => item.id === params.get("market"));
  const selected = useDashboard(s => s.selected);
  const colorMode = useDashboard(s => s.colorMode);
  const select = useDashboard(s => s.select);
  const [hydrated, setHydrated] = useState(false);
  const feed = useResource<{ venues: string[] }>("/api/v1/evidence/live-venues");
  const venues = feed.data?.venues;
  const live = venues?.includes(selected.venue) ?? false;

  useEffect(() => {
    let active = true;
    async function restoreMarket() {
      if (!useDashboard.persist.hasHydrated()) await useDashboard.persist.rehydrate();
      if (!active) return;
      if (market) select(market);
      setHydrated(true);
    }
    void restoreMarket();
    return () => { active = false; };
  }, [market, select]);

  const current = market ?? ACTIVE_MARKETS.find(item => watchKey(item) === watchKey(selected)) ?? ACTIVE_MARKETS[0]!;
  const ready = hydrated && watchKey(selected) === watchKey(current);

  function selectMarket(item: WatchItem) {
    const next = ACTIVE_MARKETS.find(candidate => watchKey(candidate) === watchKey(item));
    if (next) window.history.replaceState(null, "", tradingPath(next));
    select(item);
  }

  return (
    <div className={`wrap-wide trading-page${colorMode === "mono" ? "" : ` ${colorMode}`}`}>
      <header className="trading-heading">
        <div>
          <p className="project-eyebrow">Trading workspace</p>
          <h1>{current.name} <span>{current.symbol.split(":")[0]}</span></h1>
          <p>Binance · {marketTypeLabel(current)}</p>
        </div>
        <Quote live={live && ready} />
      </header>
      <section className="dash-grid" aria-label="Trading workspace">
        <Markets venues={venues} onSelect={selectMarket} />
        {live && ready ? <ChartWorkspace /> :
          <ChartMessage>
            {feed.error ? <div role="alert"><p>The market feed could not be reached.</p><button type="button" className="button" onClick={feed.retry}>Retry feed</button></div> :
              venues && !live ? <LiveOff label="Live chart" /> : <p role="status">Connecting to market data…</p>}
          </ChartMessage>}
        <section className="trading-analysis" aria-label="Analyst verdict">
          <EdgeStatusLabel />
          {ready ? <VerdictPanel live={live} disabledKnown={Boolean(venues)} /> : <p role="status">Preparing analyst verdict…</p>}
          <div className="trading-followup">
            <Link href="/evidence">Trading evidence</Link>
            <Link href="/planner">Open trade planner</Link>
          </div>
        </section>
      </section>
    </div>
  );
}
