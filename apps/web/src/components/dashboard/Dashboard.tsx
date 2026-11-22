"use client";

import { useEffect, useState } from "react";
import { crystalSrc } from "@/lib/catalogue";
import { API_URL } from "@/lib/config";
import { useDashboard, watchKey, type WatchItem } from "@/lib/dashboard-store";
import { useLiveQuote } from "@/lib/live-quote";
import { getMarketClient, useMarketStore } from "@/lib/market/client";
import { streamKey } from "@/lib/market/types";
import { Icon } from "../icons";
import { usePalette } from "../search/CommandPalette";
import { ChartPanel } from "./ChartPanel";
import { StreamBadge, venueLabel } from "./FeedBadge";

/** Crystal emblem per asset class (same mapping as the Atlas). */
const EMBLEM: Record<string, number> = { crypto: 0, equity: 1, etf: 1, fund: 1, forex: 3, commodity: 2, index: 4, other: 5 };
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

function SymbolHeader() {
  const sel = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const ticker = useMarketStore((s) => s.tickers[watchKey(sel)]);
  const quote = useLiveQuote();
  const key = streamKey({ venue: sel.venue, symbol: sel.symbol, tf });
  const last = quote.key === key && quote.last !== null ? quote.last : (ticker?.last ?? null);
  const chg = ticker && last !== null && ticker.ref ? ((last - ticker.ref) / ticker.ref) * 100 : null;
  const crypto = sel.assetClass === "crypto";
  const openPalette = usePalette((s) => s.setOpen);
  return (
    <header className="dash-head" data-build="panel">
      <div>
        <div className="kicker">
          <Icon name="cube" />
          {venueLabel(sel.venue)} · {sel.marketType === "perp" ? "Perpetual" : sel.marketType === "future" ? "Futures" : crypto ? "Spot" : "Cash"} ·{" "}
          {CLASS_LABEL[sel.assetClass] ?? sel.assetClass}
          <StreamBadge streamKey={key} venue={sel.venue} />
        </div>
        <h1 className="dash-title" data-build="title">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="dash-emblem" src={crystalSrc(EMBLEM[sel.assetClass] ?? 5)} alt="" width={56} height={56} />
          <span data-sample>{displaySymbol(sel)}</span>
          <em data-sample>{sel.name}</em>
          <button type="button" className="tool" onClick={() => openPalette(true)} aria-label="Change symbol" title="Change symbol (Ctrl+K)">
            <Icon name="atlas" />
          </button>
        </h1>
      </div>
      <div className="quote" aria-live="off">
        <div className="quote-row">
          <span className="quote-last" aria-label={`Last price ${fmtPrice(last)}`}>
            {fmtPrice(last)}
          </span>
          {chg !== null ? (
            <span className="quote-chg" data-dir={chg >= 0 ? "up" : "down"} title={crypto ? "Change over the last 24 hours" : "Change since the previous close"}>
              {fmtPct(chg)}
            </span>
          ) : null}
        </div>
        <dl className="quote-stats">
          <div>
            <dt>{crypto ? "24h high" : "Day high"}</dt>
            <dd>{fmtPrice(ticker?.high, last ?? undefined)}</dd>
          </div>
          <div>
            <dt>{crypto ? "24h low" : "Day low"}</dt>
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
      </div>
    </header>
  );
}

function Watchlist() {
  const sel = useDashboard((s) => s.selected);
  const select = useDashboard((s) => s.select);
  const watchlist = useDashboard((s) => s.watchlist);
  const remove = useDashboard((s) => s.removeFromWatchlist);
  const reset = useDashboard((s) => s.resetWatchlist);
  const openPalette = usePalette((s) => s.setOpen);
  const tickers = useMarketStore((s) => s.tickers);
  useEffect(() => {
    const client = getMarketClient();
    client.setTickers(watchlist.map((w) => ({ venue: w.venue, symbol: w.symbol, marketType: w.marketType })));
  }, [watchlist]);
  useEffect(() => () => getMarketClient().setTickers([]), []);
  return (
    <aside className="panel watchlist" aria-labelledby="watch-title" data-build="card">
      <div className="panel-head">
        <h2 id="watch-title">Watchlist</h2>
        <span className="count">{watchlist.length}</span>
      </div>
      <ul className="wl-list">
        {watchlist.map((w) => {
          const k = watchKey(w);
          const t = tickers[k];
          const chg = t && t.ref ? ((t.last - t.ref) / t.ref) * 100 : null;
          return (
            <li key={k} className="wl-row">
              <button type="button" className="wl-item" data-venue={w.venue} data-symbol={w.symbol} aria-pressed={k === watchKey(sel)} onClick={() => select(w)}>
                <span className="wl-sym">
                  {displaySymbol(w)}
                  {w.venue !== "binance" ? <span className="wl-tag">{w.venue === "yahoo" ? "delayed" : venueLabel(w.venue)}</span> : null}
                </span>
                <span className="wl-last">{fmtPrice(t?.last)}</span>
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

interface Deriv {
  available: boolean;
  reason?: string;
  symbol?: string;
  funding_rate?: number | null;
  next_funding_time?: number | null;
  mark_price?: number | null;
  open_interest?: number | null;
  open_interest_value?: number | null;
  fetched_at?: number;
}

/** Funding and open interest from the venue's linear perpetual (REST, refreshed every 60 s). */
function DerivativesStrip() {
  const sel = useDashboard((s) => s.selected);
  const [d, setD] = useState<{ key: string; data: Deriv | null; error: string | null } | null>(null);
  const k = watchKey(sel);
  useEffect(() => {
    if (sel.assetClass !== "crypto" || sel.venue === "coinbase") return;
    let stop = false;
    const load = async (): Promise<void> => {
      try {
        const res = await fetch(`${API_URL}/api/v1/derivatives?${new URLSearchParams({ venue: sel.venue, symbol: sel.symbol })}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as Deriv;
        if (!stop) setD({ key: k, data, error: null });
      } catch (e) {
        if (!stop) setD({ key: k, data: null, error: e instanceof Error ? e.message : "unavailable" });
      }
    };
    void load();
    const id = setInterval(() => void load(), 60_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [k, sel.assetClass, sel.venue, sel.symbol]);
  if (sel.assetClass !== "crypto" || sel.venue === "coinbase") return null;
  const cur = d?.key === k ? d : null;
  const data = cur?.data;
  return (
    <section className="deriv" aria-labelledby="deriv-title">
      <h3 id="deriv-title">Derivatives context</h3>
      {!cur ? (
        <p>Loading funding and open interest…</p>
      ) : cur.error ? (
        <p>Unavailable ({cur.error}).</p>
      ) : !data?.available ? (
        <p>{data?.reason ?? "No perpetual for this market."}</p>
      ) : (
        <>
          <dl>
            <dt>Funding</dt>
            <dd>{data.funding_rate !== null && data.funding_rate !== undefined ? `${(data.funding_rate * 100).toFixed(4)}%` : "—"}</dd>
            <dt>Next funding</dt>
            <dd>{data.next_funding_time ? new Date(data.next_funding_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}</dd>
            <dt>Open interest</dt>
            <dd>
              {data.open_interest ? `${fmtCompact(data.open_interest)} ${sel.symbol.split("/")[0]}` : "—"}
              {data.open_interest_value ? ` · ${fmtCompact(data.open_interest_value)}` : ""}
            </dd>
          </dl>
          <p>
            {venueLabel(sel.venue)} {data.symbol} · refreshed every 60 s · liquidations arrive with the agent tools
          </p>
        </>
      )}
    </section>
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
      <DerivativesStrip />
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
