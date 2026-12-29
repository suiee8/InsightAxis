"use client";

import { useEffect, useRef, useState } from "react";
import { CandlestickSeries, createChart } from "lightweight-charts";
import { IntentLink } from "@/components/IntentLink";
import { StreamBadge } from "@/components/dashboard/FeedBadge";
import { LiveOff } from "@/components/dashboard/LiveOff";
import { CHART_CHROME, PALETTES } from "@/lib/chart-engine/theme";
import { PUBLIC_MODE } from "@/lib/config";
import { getMarketClient, useMarketStore } from "@/lib/market/client";
import { streamKey } from "@/lib/market/types";
import { ACTIVE_MARKETS, tradingPath, type ActiveMarket } from "@/lib/markets";
import { useResource } from "@/lib/use-resource";
import { gridCandles } from "./candles";
import styles from "./grid.module.css";

const priceFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function MarketPanel({ market }: { market: ActiveMarket }) {
  const { symbol, venue, name, marketType } = market;
  const key = streamKey({ venue, symbol, tf: "1m" });
  const host = useRef<HTMLDivElement>(null);
  const [price, setPrice] = useState<number>();
  const [error, setError] = useState("");
  const stamp = useMarketStore(s => s.streams[key]?.dataTime);

  useEffect(() => {
    if (!host.current) return;
    const chart = createChart(host.current, {
      autoSize: true,
      layout: { background: { color: CHART_CHROME.background }, textColor: CHART_CHROME.text, fontSize: 10 },
      grid: { vertLines: { color: CHART_CHROME.grid }, horzLines: { color: CHART_CHROME.grid } },
      timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 3, barSpacing: 7, borderVisible: false },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.1 } },
      handleScroll: false, handleScale: false,
    });
    const { up, down } = PALETTES.classic;
    const series = chart.addSeries(CandlestickSeries, {
      upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false,
    });
    const candles = gridCandles(series, setPrice);
    const close = getMarketClient().open({ venue, symbol, tf: "1m" }, [], 200, {
      onSnapshot({ bars }) {
        candles.load(bars);
        setError("");
      },
      onUpdates({ updates }) { candles.apply(updates); },
      onHistoryError({ retryInMs }) {
        setError(retryInMs ? "Retrying chart…" : "Chart unavailable");
      },
    });
    return () => {
      close();
      chart.remove();
    };
  }, [venue, symbol]);

  return (
    <article className={styles.panel} aria-label={name}>
      <div className={styles.summary}>
        <div>
          <h2><IntentLink href={tradingPath(market)}>{name}</IntentLink></h2>
          <span>{symbol.split(":")[0]} {marketType === "spot" ? "spot" : "perpetual"}</span>
        </div>
        <div className={styles.quote}>
          <strong>{price === undefined ? "—" : priceFormat.format(price)}</strong>
          <div className={styles.status}>
            {error || (price === undefined ? "Loading…" : <StreamBadge streamKey={key} venue={venue} />)}
            {!error && price !== undefined && stamp != null && <time dateTime={new Date(stamp).toISOString()}>{new Date(stamp).toISOString().slice(11, 19)}</time>}
          </div>
        </div>
      </div>
      <div ref={host} className={styles.plot} role="img" aria-label={name + " one-minute candlestick chart"} />
    </article>
  );
}

export function MarketGrid() {
  const demo = PUBLIC_MODE === "demo";
  const feed = useResource<{ venues: string[] }>(demo ? null : "/api/v1/evidence/live-venues", 60_000);
  if (!demo && !feed.data) {
    return feed.error ? <button className="button" onClick={feed.retry}>Retry market feed</button> : <p role="status">Connecting to Binance…</p>;
  }
  if (!demo && !feed.data?.venues.includes("binance")) return <LiveOff label="Chart grid" />;
  return (
    <section className={styles.grid} aria-label="Binance markets">
      {ACTIVE_MARKETS.map(market => <MarketPanel key={market.id} market={market} />)}
    </section>
  );
}
