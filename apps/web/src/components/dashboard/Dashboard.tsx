"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { ScenarioReplay } from "./ScenarioReplay";
import { useSearchParams } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { PUBLIC_LIVE, PUBLIC_MODE } from "@/lib/config";
import { AnimatedPrice } from "@/components/AnimatedPrice";

import { PageTitle } from "@/components/PageTitle";
import { useDashboard, watchKey, type WatchItem } from "@/lib/dashboard-store";
import { useLiveQuote } from "@/lib/live-quote";
import { CHART_MARKETS as ACTIVE_MARKETS, marketTypeLabel, tradingPath, type ActiveMarket } from "@/lib/markets";
import { useMarketStore } from "@/lib/market/client";
import { chartQuote, quoteLabel } from "@/lib/market/quote-display";
import { streamKey } from "@/lib/market/types";
import { useMarketQuotes } from "@/lib/market/use-market-quotes";
import { useResource } from "@/lib/use-resource";
import { LiveOff } from "./LiveOff";

// Keep the browser-only chart engine out of the initial route bundle.
const ChartWorkspace = dynamic(() => import("./ChartWorkspace").then(m => m.ChartWorkspace), {
  ssr: false,
  loading: () => <section className="panel chart-panel" aria-label="Trading chart" aria-busy="true" />,
});

const percent = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;

function ChartMessage({ children }: { children: React.ReactNode }) {
  return <section className="panel chart-panel chart-message" aria-label="Trading chart">{children}</section>;
}

function MarketOverview({ current, live, venues, onSelect }: {
  current: ActiveMarket;
  live: boolean;
  venues?: string[];
  onSelect(item: WatchItem): void;
}) {
  const { quoteFor, data, error } = useMarketQuotes(ACTIVE_MARKETS, venues);
  const tf = useDashboard(s => s.tf);
  const key = streamKey({ venue: current.venue, symbol: current.symbol, tf });
  const currentMarket = watchKey(current);
  const candle = useLiveQuote(s => s.key === key ? s : null);
  const chartStreaming = useMarketStore(s => s.streams[key]?.state === "live" && !s.streams[key]?.delayed);
  const ticker = quoteFor(current);
  const quote = live && chartStreaming && candle?.last != null && candle.timestamp != null
    ? chartQuote(ticker, candle.last, candle.timestamp) : ticker;
  const last = quote?.last;
  const change = quote?.change;
  const sheet = useRef<HTMLDialogElement>(null);
  const [choosing, setChoosing] = useState(false);
  const provenance = quote ? quoteLabel(quote) : data || error ? "Quote unavailable" : "Connecting…";
  const watchlist = (
        <ul className="wl-list">
          {ACTIVE_MARKETS.map(item => {
            const key = watchKey(item);
            const selected = key === currentMarket;
            const itemQuote = selected ? quote : quoteFor(item);
            return <li key={key}>
              <button type="button" className="wl-item" data-venue={item.venue} data-symbol={item.symbol}
                aria-pressed={selected} onClick={() => { sheet.current?.close(); onSelect(item); }}>
                <span>{item.name}</span>
                <span className="wl-last" title={itemQuote ? quoteLabel(itemQuote) : undefined}>
                  {itemQuote ? <AnimatedPrice value={itemQuote.last} animate={Boolean(itemQuote.current)} /> : "—"}
                </span>
                <small className="wl-name">{item.marketType === "perp" ? "Perpetual" : "Spot"}</small>
                {itemQuote?.current ? itemQuote.change != null &&
                  <small className="market-change" data-dir={itemQuote.change >= 0 ? "up" : "down"} title="24 hour change">{percent(itemQuote.change)}</small>
                  : <small className="wl-status">{itemQuote?.source ?? (error || data ? "Unavailable" : "Connecting…")}</small>}
              </button>
            </li>;
          })}
        </ul>
  );
  return (
    <>
      <header className="trading-heading">
        <div>
          <button className="switch-market button" aria-haspopup="dialog" onClick={() => { setChoosing(true); sheet.current?.showModal(); }}>Watchlist</button>
          <PageTitle primary={current.name} accent={current.symbol.split(":")[0]} />
          <p>{marketTypeLabel(current)} · <a href="#setup-history">Setup history</a> · <Link href="/evidence#phase6">{!quote?.current || !live || last == null ? "Quote missing or stale · No verdict" : "No call · View evidence"}</Link></p>
        </div>
        {last == null && <small role="status">{provenance}</small>}
        {last != null && <div className="trading-quote">
          <strong><AnimatedPrice key={currentMarket} value={last} animate={live && !!quote?.current} /> <small>USDT</small></strong>
          {change != null && <span className="market-change" data-dir={change >= 0 ? "up" : "down"}>{percent(change)} <small>24h</small></span>}
          <small className="quote-source">{provenance}</small>
        </div>}
      </header>
      <aside className="panel trading-markets" aria-labelledby="watch-title">
        <div className="panel-head"><h2 id="watch-title">Watchlist</h2><small>24h change</small></div>
        {!choosing && watchlist}
        <dialog className="research-sheet" ref={sheet} onClose={() => setChoosing(false)} aria-label="Choose a market">
          <div className="sheet-actions">
            <button type="button" className="button" onClick={() => sheet.current?.close()}>Close</button>
          </div>
          <h2>Binance markets</h2>
          <p>Prices in USDT with 24h changes</p>
          {choosing && watchlist}
        </dialog>
      </aside>
    </>
  );
}

export function Dashboard() {
  const params = useSearchParams();
  const market = ACTIVE_MARKETS.find(item => item.id === params.get("market"));
  const selected = useDashboard(s => s.selected);
  const colorMode = useDashboard(s => s.colorMode);
  const select = useDashboard(s => s.select);
  const [hydrated, setHydrated] = useState(false);
  const feed = useResource<{ venues: string[] }>(PUBLIC_LIVE ? null : "/api/v1/evidence/live-venues", 60_000);
  const venues = PUBLIC_LIVE ? ["binance"] : feed.data?.venues;
  const live = venues?.includes(selected.venue) ?? false;

  useLayoutEffect(() => {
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
      <section className="dash-grid" aria-label="Trading workspace">
        <MarketOverview current={current} live={live && ready} venues={venues} onSelect={selectMarket} />
        {ready && (live || PUBLIC_MODE === "demo") ? <ChartWorkspace /> :
          <ChartMessage>
            {feed.error ? <div role="alert"><p>The market feed could not be reached.</p><button type="button" className="button" onClick={feed.retry}>Retry feed</button></div> :
              venues && !live ? <LiveOff label="Live chart" /> : <p role="status">Connecting to market data…</p>}
          </ChartMessage>}
        <section className="trading-analysis" id="setup-history" aria-label="Historical setups">
          <ScenarioReplay key={current.symbol} symbol={current.symbol} />
          <div className="trading-followup">
            <Link href="/evidence">Trading evidence</Link>
            <Link href="/planner">Open trade planner</Link>
          </div>
        </section>
      </section>
    </div>
  );
}
