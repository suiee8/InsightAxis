"use client";

import { specsFor } from "@insightaxis/indicators";
import { useEffect, useRef, useState } from "react";
import { createLightweightEngine } from "@/lib/chart-engine/lightweight";
import { ChartSync } from "@/lib/chart-engine/sync";
import { useDashboard, watchKey, type WatchItem } from "@/lib/dashboard-store";
import { getMarketClient } from "@/lib/market/client";
import { streamKey, TIMEFRAMES, type Timeframe } from "@/lib/market/types";
import { ChartPanel } from "./ChartPanel";
import { LiveOff } from "./LiveOff";
import { TimeZoneSelect } from "@/components/TimeZoneSelect";
import { BarReplay } from "./BarReplay";
import { StreamBadge, venueLabel } from "./FeedBadge";

export function ChartWorkspace({ liveVenues }: { liveVenues: string[] | null }) {
  const count = useDashboard((s) => s.chartLayout);
  const setCount = useDashboard((s) => s.setChartLayout);
  const additional = useDashboard((s) => s.additionalCharts);
  const selected = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const [sync] = useState(() => new ChartSync());
  const [replay, setReplay] = useState(false);
  const replayStream = { venue: selected.venue, symbol: selected.symbol, tf };
  return (
    <div className="chart-workspace" data-chart-count={replay ? 1 : count}>
      <div className="chart-layout filter-list" role="group" aria-label="Chart layout">
        {([1, 2, 4] as const).map((size) => (
          <button type="button" key={size} aria-pressed={count === size} onClick={() => setCount(size)} disabled={replay}>
            {size} {size === 1 ? "chart" : "charts"}
          </button>
        ))}
        <button type="button" aria-pressed={replay} disabled={!liveVenues} onClick={() => setReplay(!replay)}>Bar replay</button>
        <TimeZoneSelect />
      </div>
      <div className="chart-grid" hidden={replay}>
        <ChartPanel enabled={liveVenues !== null} sync={count > 1 ? sync : undefined} />
        {liveVenues && additional.slice(0, count - 1).map((chart, index) => (
          <AdditionalChart key={index} {...chart} index={index} sync={sync} live={liveVenues.includes(chart.market.venue)} />
        ))}
      </div>
      {replay ? <BarReplay key={streamKey(replayStream)} {...replayStream} /> : null}
    </div>
  );
}

function AdditionalChart({ market, timeframe, index, sync, live }: { market: WatchItem; timeframe: Timeframe; index: number; sync: ChartSync; live: boolean }) {
  const watchlist = useDashboard((s) => s.watchlist);
  const setChart = useDashboard((s) => s.setAdditionalChart);
  const options = watchlist.some((item) => watchKey(item) === watchKey(market)) ? watchlist : [market, ...watchlist];
  const ref = { venue: market.venue, symbol: market.symbol, tf: timeframe };
  return (
    <section className="panel chart-panel additional-chart" aria-label={`Chart ${index + 2}: ${market.symbol}`}>
      <div className="chart-toolbar">
        <select aria-label={`Chart ${index + 2} symbol`} value={watchKey(market)} onChange={(event) => {
          const selected = options.find((item) => watchKey(item) === event.currentTarget.value);
          if (selected) setChart(index, { market: selected, timeframe: selected.venue === "yahoo" && timeframe === "4h" ? "1h" : timeframe });
        }}>
          {options.map((item) => <option key={watchKey(item)} value={watchKey(item)}>{item.symbol} · {venueLabel(item.venue)}</option>)}
        </select>
        <select aria-label={`Chart ${index + 2} timeframe`} value={timeframe} onChange={(event) => setChart(index, { market, timeframe: event.currentTarget.value as Timeframe })}>
          {TIMEFRAMES.filter((tf) => market.venue !== "yahoo" || tf !== "4h").map((tf) => <option key={tf} value={tf}>{tf}</option>)}
        </select>
        <StreamBadge streamKey={streamKey(ref)} venue={market.venue} />
      </div>
      {live ? <AdditionalPlot key={streamKey(ref)} venue={ref.venue} symbol={ref.symbol} timeframe={ref.tf} sync={sync} /> : <LiveOff label="Live chart" />}
    </section>
  );
}

function AdditionalPlot({ venue, symbol, timeframe, sync }: { venue: string; symbol: string; timeframe: Timeframe; sync: ChartSync }) {
  const host = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("Loading chart history…");
  useEffect(() => {
    if (!host.current) return;
    const { style, scaleMode, colorMode, indicators } = useDashboard.getState();
    const engine = createLightweightEngine(host.current, { style, scaleMode, colorMode });
    const detach = sync.attach(engine, host.current);
    const client = getMarketClient();
    const ref = { venue, symbol, tf: timeframe };
    const key = streamKey(ref);
    const close = client.open(ref, specsFor(indicators), 2000, {
      onSnapshot: (m) => {
        engine.setSnapshot({
          symbol, timeframe, bars: m.bars, meta: m.meta, columns: m.columns, ind: m.ind,
          precision: m.instrument.price_precision ?? null, keepView: m.keepView, prepended: m.prepended,
        });
        sync.align(engine);
        setMessage(m.bars.t.length ? "" : "No chart history available.");
      },
      onUpdates: (m) => { engine.applyUpdates(m.updates); },
      onHistoryError: (m) => setMessage(m.message),
    });
    const unsubscribe = useDashboard.subscribe((state, previous) => {
      if (state.style !== previous.style) engine.setStyle(state.style);
      if (state.colorMode !== previous.colorMode) engine.setColorMode(state.colorMode);
      if (state.scaleMode !== previous.scaleMode) engine.setScaleMode(state.scaleMode);
      const primary = streamKey({ venue: state.selected.venue, symbol: state.selected.symbol, tf: state.tf });
      if (state.indicators !== previous.indicators && key !== primary) client.setSpecs(key, specsFor(state.indicators));
    });
    return () => {
      unsubscribe();
      close();
      detach();
      engine.destroy();
    };
  }, [venue, symbol, timeframe, sync]);
  return (
    <div className="additional-plot">
      <div className="chart-host" ref={host} />
      {message ? <p role="status" className="additional-chart-status">{message}</p> : null}
    </div>
  );
}
