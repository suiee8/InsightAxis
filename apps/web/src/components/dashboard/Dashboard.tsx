"use client";

import { useEffect } from "react";
import { crystalSrc } from "@/lib/catalogue";
import { WATCHLIST, useDashboard } from "@/lib/dashboard-store";
import { useLiveQuote } from "@/lib/live-quote";
import { getMarketClient, useMarketStore } from "@/lib/market/client";
import { streamKey } from "@/lib/market/types";
import { Icon } from "../icons";
import { ChartPanel } from "./ChartPanel";
import { FeedBadge } from "./FeedBadge";

const fmtPrice = (x: number | null | undefined, ref?: number): string => {
  if (x === null || x === undefined || !Number.isFinite(x)) return "—";
  const mag = Math.abs(ref ?? x);
  const d = mag >= 1000 ? 2 : mag >= 1 ? 4 : 6;
  return x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
};
const fmtPct = (x: number): string => `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`;
const fmtCompact = (x: number): string => x.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 });

function SymbolHeader() {
  const symbol = useDashboard((s) => s.symbol);
  const tf = useDashboard((s) => s.tf);
  const item = WATCHLIST.find((w) => w.symbol === symbol);
  const ticker = useMarketStore((s) => s.tickers[symbol]);
  const quote = useLiveQuote();
  const key = streamKey({ venue: "binance", symbol, tf });
  const last = quote.key === key && quote.last !== null ? quote.last : (ticker?.last ?? null);
  const chg = ticker && last !== null && ticker.open ? ((last - ticker.open) / ticker.open) * 100 : null;
  const [base, quoteAsset] = symbol.split("/");
  return (
    <header className="dash-head" data-build="panel">
      <div>
        <div className="kicker">
          <Icon name="cube" />
          Binance · Spot · Crypto
          <FeedBadge />
        </div>
        <h1 className="dash-title" data-build="title">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="dash-emblem" src={crystalSrc(0)} alt="" width={56} height={56} />
          <span data-sample>{symbol}</span>
          <em data-sample>{item?.name ?? base}</em>
        </h1>
      </div>
      <div className="quote" aria-live="off">
        <div className="quote-row">
          <span className="quote-last" aria-label={`Last price ${fmtPrice(last)} ${quoteAsset}`}>
            {fmtPrice(last)}
          </span>
          {chg !== null ? (
            <span className="quote-chg" data-dir={chg >= 0 ? "up" : "down"} title="Change over the last 24 hours">
              {fmtPct(chg)}
            </span>
          ) : null}
        </div>
        <dl className="quote-stats">
          <div>
            <dt>24h high</dt>
            <dd>{fmtPrice(ticker?.high, last ?? undefined)}</dd>
          </div>
          <div>
            <dt>24h low</dt>
            <dd>{fmtPrice(ticker?.low, last ?? undefined)}</dd>
          </div>
          <div>
            <dt>24h vol</dt>
            <dd>{ticker ? `${fmtCompact(ticker.quoteVolume)} ${quoteAsset}` : "—"}</dd>
          </div>
        </dl>
      </div>
    </header>
  );
}

function Watchlist() {
  const symbol = useDashboard((s) => s.symbol);
  const set = useDashboard((s) => s.set);
  const tickers = useMarketStore((s) => s.tickers);
  useEffect(() => {
    const client = getMarketClient();
    client.setTickers(WATCHLIST.map((w) => w.symbol));
    return () => client.setTickers([]);
  }, []);
  return (
    <aside className="panel watchlist" aria-labelledby="watch-title" data-build="card">
      <div className="panel-head">
        <h2 id="watch-title">Watchlist</h2>
        <span className="count">Binance spot</span>
      </div>
      <ul className="wl-list">
        {WATCHLIST.map((w) => {
          const t = tickers[w.symbol];
          const chg = t && t.open ? ((t.last - t.open) / t.open) * 100 : null;
          return (
            <li key={w.symbol}>
              <button type="button" className="wl-item" aria-pressed={w.symbol === symbol} onClick={() => set({ symbol: w.symbol })}>
                <span className="wl-sym">{w.symbol}</span>
                <span className="wl-last">{fmtPrice(t?.last)}</span>
                <span className="wl-name">{w.name}</span>
                <span className="wl-chg" data-dir={chg === null ? undefined : chg >= 0 ? "up" : "down"}>
                  {chg === null ? "—" : fmtPct(chg)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function VerdictPanel() {
  return (
    <aside className="panel verdict" aria-labelledby="verdict-title" data-build="card">
      <div className="panel-head">
        <h2 id="verdict-title">Analyst verdict</h2>
        <span className="badge" data-state="planned">
          Phase 6
        </span>
      </div>
      <div className="empty">
        <Icon name="atlas" />
        <h3>No verdict yet</h3>
        <p>
          The analyst agent arrives in Phase 6. It will show bias, confidence, entry, stop and targets, and every number on this card will trace back to a
          deterministic tool result. &ldquo;No trade&rdquo; is a valid answer.
        </p>
      </div>
      <div className="verdict-foot">Information only, not investment advice.</div>
    </aside>
  );
}

export function Dashboard() {
  const colorMode = useDashboard((s) => s.colorMode);
  useEffect(() => {
    void useDashboard.persist.rehydrate();
  }, []);
  return (
    <div className={colorMode === "classic" ? "wrap-wide classic" : "wrap-wide"}>
      <SymbolHeader />
      <div className="dash-grid">
        <Watchlist />
        <ChartPanel />
        <VerdictPanel />
      </div>
    </div>
  );
}
