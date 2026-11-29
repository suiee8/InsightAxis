"use client";

import { useEffect, useState } from "react";
import { useDashboard, watchKey, type WatchItem } from "@/lib/dashboard-store";
import { useLiveQuote } from "@/lib/live-quote";
import { getMarketClient, useMarketStore } from "@/lib/market/client";
import { streamKey } from "@/lib/market/types";
import { Icon } from "../icons";
import { usePalette } from "../search/CommandPalette";
import { ChartWorkspace } from "./ChartWorkspace";
import { StreamBadge, venueLabel } from "./FeedBadge";
import { VerdictPanel } from "./VerdictPanel";
import { LiveOff } from "./LiveOff";
import { EvidenceStatsPanel } from "@/components/evidence/EvidenceStatsPanel";

const CLASS_LABEL: Record<string, string> = {
  crypto: "Crypto",
  equity: "Stock",
  etf: "ETF",
  fund: "Fund",
  forex: "Forex",
  commodity: "Commodity",
  index: "Index",
  other: "Other",
};

const fmtPrice = (x: number | null | undefined, ref?: number): string => {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  const mag = Math.abs(ref ?? x);
  const d = mag >= 1000 ? 2 : mag >= 10 ? 2 : mag >= 1 ? 4 : 6;
  return x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
};
const fmtPct = (x: number): string => `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`;
const fmtCompact = (x: number): string => x.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 });
const displaySymbol = (w: WatchItem): string => (w.marketType === "perp" ? w.symbol.split(":")[0] + " perp" : w.symbol);

function SymbolHeader({ live }: { live: boolean }) {
  const sel = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const ticker = useMarketStore((s) => s.tickers[watchKey(sel)]);
  const quote = useLiveQuote();
  const key = streamKey({ venue: sel.venue, symbol: sel.symbol, tf });
  const last = quote.key === key && quote.last !== null ? quote.last : (ticker?.last ?? null);
  const chg = ticker && last !== null && ticker.ref ? ((last - ticker.ref) / ticker.ref) * 100 : null;
  const exchange = sel.marketType === "spot" || sel.marketType === "perp";
  const openPalette = usePalette((s) => s.setOpen);
  return (
    <header className="dash-head" data-build="panel">
      <div>
        <div className="kicker">
          <Icon name="cube" />
          {venueLabel(sel.venue)} · {sel.marketType === "perp" ? "Perpetual" : sel.marketType === "future" ? "Futures" : sel.marketType === "spot" ? "Spot" : "Cash"} ·{" "}
          {CLASS_LABEL[sel.assetClass] ?? sel.assetClass}
          {live ? <StreamBadge streamKey={key} venue={sel.venue} /> : null}
        </div>
        <h1 className="dash-title" data-build="title">
          <span data-sample>{displaySymbol(sel)}</span>
          <em data-sample>{sel.name}</em>
          <button type="button" className="tool" onClick={() => openPalette(true)} aria-label="Change symbol" title="Change symbol (Ctrl+K)">
            <Icon name="atlas" />
          </button>
        </h1>
      </div>
      {live ? <div className="quote" aria-live="off">
        <div className="quote-row">
          <span className="quote-last" aria-label={`Last price ${fmtPrice(last)}`}>
            {fmtPrice(last)}
          </span>
          {chg !== null ? (
            <span className="quote-chg" data-dir={chg >= 0 ? "up" : "down"} title={exchange ? "Change over the last 24 hours" : "Change since the previous close"}>
              {fmtPct(chg)}
            </span>
          ) : null}
        </div>
        <dl className="quote-stats">
          <div>
            <dt>{exchange ? "24h high" : "Day high"}</dt>
            <dd>{fmtPrice(ticker?.high, last ?? undefined)}</dd>
          </div>
          <div>
            <dt>{exchange ? "24h low" : "Day low"}</dt>
            <dd>{fmtPrice(ticker?.low, last ?? undefined)}</dd>
          </div>
          {ticker?.quoteVolume ? (
            <div>
              <dt>24h vol</dt>
              <dd>{fmtCompact(ticker.quoteVolume)}</dd>
            </div>
          ) : null}
          {ticker?.delayed ? (
            <div>
              <dt>Quote</dt>
              <dd>delayed</dd>
            </div>
          ) : null}
        </dl>
      </div> : null}
    </header>
  );
}

function Watchlist({ venues }: { venues: string[] | null }) {
  const sel = useDashboard((s) => s.selected);
  const select = useDashboard((s) => s.select);
  const watchlist = useDashboard((s) => s.watchlist);
  const remove = useDashboard((s) => s.removeFromWatchlist);
  const reset = useDashboard((s) => s.resetWatchlist);
  const openPalette = usePalette((s) => s.setOpen);
  const tickers = useMarketStore((s) => s.tickers);
  useEffect(() => {
    const client = getMarketClient();
    client.setTickers(watchlist.filter((w) => venues?.includes(w.venue)).map((w) => ({ venue: w.venue, symbol: w.symbol, marketType: w.marketType })));
  }, [venues, watchlist]);
  useEffect(() => () => getMarketClient().setTickers([]), []);
  return (
    <aside className="panel watchlist" aria-labelledby="watch-title" data-build="card">
      <div className="panel-head">
        <h2 id="watch-title">Watchlist</h2>
        <span className="count">{watchlist.length}</span>
      </div>
      {venues?.length === 0 ? <LiveOff label="Watchlist live quotes" /> : null}
      {!!venues?.length && watchlist.some((item) => !venues.includes(item.venue)) ?
        <p className="ai-sub">For disabled rows, add their exchange to <code>IA_VENUES</code> and restart the API.</p> : null}
      <ul className="wl-list">
        {watchlist.map((w) => {
          const k = watchKey(w);
          const enabled = venues?.includes(w.venue);
          const t = enabled ? tickers[k] : undefined;
          const chg = t && t.ref ? ((t.last - t.ref) / t.ref) * 100 : null;
          return (
            <li key={k} className="wl-row">
              <button type="button" className="wl-item" data-venue={w.venue} data-symbol={w.symbol} aria-pressed={k === watchKey(sel)} onClick={() => select(w)}>
                <span className="wl-sym">
                  {displaySymbol(w)}
                  {w.venue !== "binance" ? <span className="wl-tag">{w.venue === "yahoo" ? "delayed" : venueLabel(w.venue)}</span> : null}
                </span>
                <span className="wl-last">{venues && !enabled ? "Feed disabled" : fmtPrice(t?.last)}</span>
                <span className="wl-name">{w.name}</span>
                <span className="wl-chg" data-dir={chg === null ? undefined : chg >= 0 ? "up" : "down"}>
                  {chg === null ? "—" : fmtPct(chg)}
                </span>
              </button>
              <button type="button" className="wl-remove" aria-label={`Remove ${w.symbol} from the watchlist`} title="Remove" onClick={() => remove(k)}>
                <Icon name="minus" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="wl-foot">
        <button type="button" onClick={() => openPalette(true)}>
          + Add symbol
        </button>
        <button type="button" onClick={reset}>
          Reset
        </button>
      </div>
    </aside>
  );
}


export function Dashboard() {
  const colorMode = useDashboard((s) => s.colorMode);
  const selectedVenue = useDashboard((s) => s.selected.venue);
  const [venues, setVenues] = useState<string[] | null>(null);
  const [feedError, setFeedError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/v1/evidence/live-venues", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Live configuration unavailable");
        return response.json() as Promise<{ venues: string[] }>;
      })
      .then((result) => setVenues(result.venues))
      .catch(() => { if (!controller.signal.aborted) setFeedError(true); });
    return () => controller.abort();
  }, []);
  const live = venues?.includes(selectedVenue) ?? false;
  const [sidePanel, setSidePanel] = useState<"watchlist" | "verdict">("verdict");
  useEffect(() => {
    void useDashboard.persist.rehydrate();
  }, []);
  return (
    <div className={colorMode === "classic" ? "wrap-wide classic" : "wrap-wide"}>
      <SymbolHeader live={live} />
      <div className="dash-grid" data-side-panel={sidePanel}>
        <div className="dash-panel-toggle filter-list" role="group" aria-label="Dashboard panel">
          <button type="button" aria-pressed={sidePanel === "watchlist"} onClick={() => setSidePanel("watchlist")}>Watchlist</button>
          <button type="button" aria-pressed={sidePanel === "verdict"} onClick={() => setSidePanel("verdict")}>Analyst verdict</button>
        </div>
        <Watchlist venues={venues} />
        {live ? <ChartWorkspace liveVenues={venues ?? []} /> : (
          <section className="panel chart-panel" aria-label="Live chart">
            {venues ? <LiveOff label="Live chart" /> : <p className="ai-sub">{feedError ? "Live feed configuration unavailable. Check the API and reload." : "Checking live chart availability…"}</p>}
          </section>
        )}
        <VerdictPanel live={live} disabledKnown={venues !== null} />
      </div>
      <EvidenceStatsPanel title="Dashboard evidence" comparison />
    </div>
  );
}
