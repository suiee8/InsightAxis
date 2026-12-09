"use client";

import { useEffect, useRef, useState } from "react";
import { DEFAULT_WATCHLIST, useDashboard, watchKey, type WatchItem } from "@/lib/dashboard-store";
import { motionDisabled, subscribeMotion } from "@/lib/motion";
import { useLiveQuote } from "@/lib/live-quote";
import { getMarketClient, useMarketStore } from "@/lib/market/client";
import { streamKey } from "@/lib/market/types";
import dynamic from "next/dynamic";
import { StreamBadge, venueLabel } from "./FeedBadge";
import { LiveOff } from "./LiveOff";

const ChartWorkspace = dynamic(() => import("./ChartWorkspace").then(m=>m.ChartWorkspace), {
  ssr: false,
  loading: () => <section className="panel chart-panel" aria-label="Trading chart"><p role="status">Loading chart tools…</p></section>,
});

const VerdictPanel = dynamic(() => import("./VerdictPanel").then(m=>m.VerdictPanel), {
  ssr: false,
  loading: () => <p role="status">Loading verdict tools…</p>,
});
const EvidenceStatsPanel = dynamic(() => import("@/components/evidence/EvidenceStatsPanel").then(m=>m.EvidenceStatsPanel));

function DeferredVerdict({ live, disabledKnown }: { live:boolean; disabledKnown:boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted,setMounted] = useState(false);
  useEffect(()=>{
    const node=ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry])=>{
      if (!entry?.isIntersecting) return;
      setMounted(true);
      observer.disconnect();
    },{rootMargin:"160px"});
    observer.observe(node);
    return () => observer.disconnect();
  },[]);
  return <div ref={ref} className="verdict-slot">
    {mounted ? <VerdictPanel live={live} disabledKnown={disabledKnown} /> : <p className="ai-sub">Analyst verdict</p>}
  </div>;
}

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
const displaySymbol = (w: WatchItem): string => (w.symbol.split(":")[0] ?? w.symbol).replace("/", "");

function PriceCountUp({ value, reference }: { value: number | null; reference?: number }) {
  const element = useRef<HTMLSpanElement>(null);
  const previous = useRef<number | null>(null);
  const current = useRef(value);
  const [displayed, setDisplayed] = useState(value);

  useEffect(() => {
    const prior = previous.current;
    previous.current = value;
    if (value === null || prior === null || value === prior || motionDisabled()) {
      current.current = value;
      setDisplayed(value);
      return;
    }

    const from = current.current ?? prior;
    const started = performance.now();
    const direction = value > prior ? "up" : "down";
    let frame = 0;
    let lastFrame = 0;
    let animation: Animation | undefined;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(frame);
      animation?.cancel();
      current.current = value;
      setDisplayed(value);
    };
    const render = (now: number) => {
      if (now - lastFrame < 1000 / 30) {
        frame = requestAnimationFrame(render);
        return;
      }
      lastFrame = now;
      const progress = Math.min(1, (now - started) / 200);
      const eased = 1 - (1 - progress) ** 3;
      const next = from + (value - from) * eased;
      current.current = next;
      setDisplayed(next);
      if (progress === 1) finish();
      else frame = requestAnimationFrame(render);
    };
    const node = element.current;
    if (node && typeof node.animate === "function") {
      animation = node.animate(
        [
          { opacity: 0.62, transform: `translateY(${direction === "up" ? 2 : -2}px)` },
          { opacity: 1, transform: "translateY(0)" },
        ],
        { duration: 200, easing: "ease-out" },
      );
    }
    const unsubscribeMotion = subscribeMotion(() => {
      if (motionDisabled()) finish();
    });
    const onVisibilityChange = () => {
      if (document.hidden) finish();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    frame = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(frame);
      animation?.cancel();
      unsubscribeMotion();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [value]);

  return (
    <span
      ref={element}
      className="quote-last"
      aria-label={value === null ? "Last price unavailable" : `Last price ${fmtPrice(value)} USDT`}
    >
      {fmtPrice(displayed, reference)}
    </span>
  );
}

function SymbolHeader({ live, checking }: { live: boolean; checking: boolean }) {
  const sel = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const ticker = useMarketStore((s) => live ? s.tickers[watchKey(sel)] : undefined);
  const quote = useLiveQuote();
  const key = streamKey({ venue: sel.venue, symbol: sel.symbol, tf });
  const last = live && quote.key === key && quote.last !== null ? quote.last : (ticker?.last ?? null);
  const chg = ticker && last !== null && ticker.ref ? ((last - ticker.ref) / ticker.ref) * 100 : null;
  const exchange = sel.marketType === "spot" || sel.marketType === "perp";
  return (
    <header className="dash-head" data-build="panel">
      <div>
        <div className="kicker">
          {venueLabel(sel.venue)} · {sel.marketType === "perp" ? "USDT perpetual" : "USDT spot"} ·{" "}
          {CLASS_LABEL[sel.assetClass] ?? sel.assetClass}
          <span className="dash-feed">{live
            ? <StreamBadge streamKey={key} venue={sel.venue} />
            : <span className="badge">{checking ? "Checking feed" : "Feed unavailable"}</span>}</span>
        </div>
        <h1 className="dash-title" data-build="title">
          <span data-sample>{displaySymbol(sel)}</span>
          <em data-sample>{sel.name}</em>
        </h1>
      </div>
      <div className="quote" aria-live="off">
        <div className="quote-row">
          <PriceCountUp value={last} reference={last ?? undefined} />
          <span className="quote-unit">USDT</span>
          <span className="quote-chg" data-dir={chg === null ? undefined : chg >= 0 ? "up" : "down"} title={exchange ? "Change over the last 24 hours" : "Change since the previous close"}>
            {chg === null ? "—" : fmtPct(chg)}
          </span>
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
          <div>
            <dt>24h vol</dt>
            <dd>{ticker?.quoteVolume == null ? "—" : fmtCompact(ticker.quoteVolume)}</dd>
          </div>
        </dl>
      </div>
    </header>
  );
}

function Watchlist({ venues, onSelect }: { venues: string[] | null; onSelect: (item: WatchItem) => void }) {
  const sel = useDashboard((s) => s.selected);
  const watchlist = DEFAULT_WATCHLIST;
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
              <button type="button" className="wl-item" data-venue={w.venue} data-symbol={w.symbol} aria-pressed={k === watchKey(sel)} onClick={() => onSelect(w)}>
                <span className="wl-sym">
                  {displaySymbol(w)}
                  {w.marketType === "perp" ? <span className="wl-tag">Perpetual</span> : null}
                </span>
                <span className="wl-last">{venues && !enabled ? "Feed disabled" : fmtPrice(t?.last)}</span>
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


export function Dashboard() {
  const colorMode = useDashboard((s) => s.colorMode);
  const selectedVenue = useDashboard((s) => s.selected.venue);
  const select = useDashboard((s) => s.select);
  const workspace = useRef<HTMLElement>(null);
  function selectMarket(item: WatchItem) {
    select(item);
    workspace.current?.focus({ preventScroll: true });
    workspace.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }
  const [venues, setVenues] = useState<string[] | null>(null);
  const [feedError, setFeedError] = useState(false);
  const [feedAttempt, setFeedAttempt] = useState(0);
  const [showEvidence,setShowEvidence] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/v1/evidence/live-venues", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]), cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Live configuration unavailable");
        return response.json() as Promise<{ venues: string[] }>;
      })
      .then((result) => setVenues(result.venues))
      .catch(() => { if (!controller.signal.aborted) setFeedError(true); });
    return () => controller.abort();
  }, [feedAttempt]);
  const live = venues?.includes(selectedVenue) ?? false;
  const [sidePanel, setSidePanel] = useState<"watchlist" | "verdict">("verdict");
  useEffect(() => {
    void useDashboard.persist.rehydrate();
  }, []);
  return (
    <div className={`wrap-wide${colorMode === "classic" ? " classic" : colorMode === "brand" ? " brand" : ""}`}>
      <SymbolHeader live={live} checking={!venues && !feedError} />
      <section ref={workspace} className="dash-grid" data-side-panel={sidePanel} aria-label="Trading workspace" tabIndex={-1}>
        {live || (!venues && !feedError) ? <ChartWorkspace liveVenues={venues} /> : (
          <section className="panel chart-panel" aria-label="Live chart">
            {venues ? <LiveOff label="Live chart" /> : (
              <div>
                <p className="ai-sub" role="alert">The market feed settings service did not respond. It is safe to try again.</p>
                <button type="button" className="button mini-btn" onClick={() => {
                  setFeedError(false);
                  setFeedAttempt((attempt) => attempt + 1);
                }}>Retry feed settings</button>
              </div>
            )}
          </section>
        )}
        <div className="dash-panel-toggle filter-list" role="group" aria-label="Trading side panel">
          <button type="button" aria-pressed={sidePanel === "watchlist"} onClick={() => setSidePanel("watchlist")}>Watchlist</button>
          <button type="button" aria-pressed={sidePanel === "verdict"} onClick={() => setSidePanel("verdict")}>Analyst verdict</button>
        </div>
        <Watchlist venues={venues} onSelect={selectMarket} />
        <DeferredVerdict live={live} disabledKnown={venues !== null} />
      </section>
      <details className="workspace-disclosure" onToggle={e=>setShowEvidence(e.currentTarget.open)}>
        <summary>Trading evidence</summary>
        {showEvidence ? <EvidenceStatsPanel title="Trading evidence" comparison /> : null}
      </details>
    </div>
  );
}
