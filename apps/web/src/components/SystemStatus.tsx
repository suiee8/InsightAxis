"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PUBLIC_LIVE, PUBLIC_MODE } from "@/lib/config";
import { ACTIVE_MARKETS, tradingPath } from "@/lib/markets";
import { useMarketQuotes } from "@/lib/market/use-market-quotes";
import { quoteLabel } from "@/lib/market/quote-display";
import { timeLabel } from "@/lib/phase12";

type Snapshot = {
  mode: string; checked: number; stats: number | null; archive: number | null;
  api: null | { freshness: {venue: string; symbol: string; last_close: number | null}[];
    learning?: { last_capture: number | null; pending: number; oldest_pending: number | null; data_issues: number; capture_paused: boolean; enabled: boolean };
    evidence_configured: boolean; ai_configured: boolean; ai_test_at: number | null; alerts: {rules: number; push: number; telegram: boolean; last_event: number | null; push_sent: number | null} };
  recorder: null | { updated: number; written: number | null; started: number | null; gaps: number | null };
};
async function fetchStatus(signal: AbortSignal) {
  const r = await fetch("/api/system-status", { signal, cache: "no-store" });
  if (!r.ok) throw new Error("System status unavailable");
  return r.json() as Promise<Snapshot>;
}
function useStatus(refresh: number, auto = false) {
  const [state,set] = useState<{ data?: Snapshot; error?: boolean }>();
  useEffect(() => {
    const controller = new AbortController();
    const update = () => { void fetchStatus(controller.signal).then(data => set({data}), () => { if (!controller.signal.aborted) set({error:true}); }); };
    update();
    const timer = auto ? setInterval(update,60_000) : undefined;
    return () => { controller.abort(); clearInterval(timer); };
  },[refresh,auto]);
  return state;
}
export function DemoBanner() {
  return PUBLIC_MODE === "demo" && !PUBLIC_LIVE ? <p className="mode-banner" role="status">Demo snapshot. Prices are historical.</p> : null;
}
export function StatusChip() {
  const state = useStatus(0, true);
  const data = state?.data;
  const label = PUBLIC_LIVE ? "Binance markets" : PUBLIC_MODE === "demo" ? "Demo data" : state?.error || (data && !data.api) ? "Service offline"
    : data ? (data.api?.freshness.some(m => m.last_close != null && data.checked - m.last_close <= 8*3_600_000) ? "Data ready" : "Data status") : "Checking";
  return <Link href="/status" className="mast-control status-chip" aria-label={`Service status, ${label}`}>{label}</Link>;
}
function PublicMarketStatus() {
  const { quoteFor, error, data, retry } = useMarketQuotes(ACTIVE_MARKETS);
  return <>
    <p>This read-only workspace uses Binance spot prices for Bitcoin and Ethereum and USDT perpetual contracts for gold and silver.</p>
    <section className="status-grid" aria-label="Latest exchange quotes">
      {ACTIVE_MARKETS.map(market => {
        const quote = quoteFor(market);
        return <div key={market.id} className="panel status-card">
          <h2>{market.name}</h2>
          <p>{quote ? quoteLabel(quote) : error || data ? "Quote unavailable" : "Connecting…"}</p>
          <Link href={tradingPath(market)}>Open {market.name} chart</Link>
        </div>;
      })}
    </section>
    <p>Charts stream trades and candles. If the stream stops, the chart requests fresh candles every five seconds.</p>
    {error && ACTIVE_MARKETS.some(m => !quoteFor(m)?.current) && <button type="button" className="button mini-btn" onClick={retry}>Retry quotes</button>}
  </>;
}
export function StatusDetails() {
  return PUBLIC_LIVE ? <PublicMarketStatus /> : <ServiceDetails />;
}
function ServiceDetails() {
  const [refresh,setRefresh] = useState(0);
  const state = useStatus(refresh);
  if (!state) return <p role="status">Checking service status…</p>;
  if (!state.data) return <p role="alert">Service status is unavailable. Try again in a moment. <button type="button" className="button mini-btn" onClick={() => setRefresh(v=>v+1)}>Retry</button></p>;
  const d = state.data;
  const demo = d.mode === "demo";
  const rec = d.recorder;
  const learning = d.api?.learning;
  const fresh = d.api?.freshness.some(m => m.last_close != null && d.checked - m.last_close <= 8*3_600_000);
  const cached = d.api?.freshness.some(m => m.last_close != null);
  const row = (name:string, detail:string, updated:number|null|undefined, fix:string) => (
    <div className="panel status-card" key={name}><h2>{name}</h2><p>{detail}</p><p className="ai-sub">Last update {timeLabel(updated)}</p><p>{fix}</p></div>
  );
  return <>
    <p>Checked {timeLabel(d.checked)} <button type="button" className="button mini-btn" onClick={() => setRefresh(v=>v+1)}>Refresh</button></p>
    <div className="status-grid">
      {row("Market feed", demo ? "Demo snapshot" : fresh ? "Recent exchange candles" : cached ? "Cached exchange history" : "Unavailable",
        d.api ? Math.max(...d.api.freshness.map(m=>m.last_close ?? 0)) || null : null, "Open Trading to see the current stream status.")}
      {row("Statistics publication", d.stats ? (d.checked-d.stats>3_600_000 ? "Last publication is over one hour old" : "Published") : "No publication available",
        d.stats, "Refresh to check for new results.")}
      {row("Market archive", d.api?.evidence_configured ? (d.archive == null ? "Configured. Verification unavailable." : `${d.archive} verified series`) : "Unavailable or unconfigured", d.archive == null ? null : d.checked,
        "Open Data coverage to review verified history.")}
      {row("Market recording", rec ? `${d.checked-rec.updated<600_000 ? "Reporting" : "Health report is stale"} · gaps ${rec.gaps ?? "not recorded"} · uptime ${rec.started ? Math.max(0, Math.floor((rec.updated-rec.started)/60000))+" min" : "not recorded"}` : "No recent health report",
        rec?.written, "Ask your host operator about gaps in market history.")}
      {row("Paper learning", learning ? !learning.enabled ? "Paused" : learning.capture_paused ? "Storage limit reached" :
        `${learning.pending} pending · ${learning.data_issues} data issues` : "Unavailable", learning?.last_capture,
        learning?.oldest_pending ? `Oldest observation starts ${timeLabel(learning.oldest_pending)}.` : "Waiting for observations.")}
      {row("AI provider", d.api?.ai_configured ? "Configured" : "Unavailable or unconfigured", d.api?.ai_test_at, "Test the provider in AI models.")}
      {row("Alerts and delivery", d.api ? `${d.api.alerts.rules} enabled rules · ${d.api.alerts.push} browser subscriptions · Telegram ${d.api.alerts.telegram ? "configured" : "off"}` : "Unavailable",
        d.api?.alerts.last_event, d.api?.alerts.push_sent == null ? "Use the alert test to verify delivery." : `Last recorded alert accepted by ${d.api.alerts.push_sent} push endpoints.`)}
    </div>
    <section className="evidence-panel"><h2>Data freshness per market</h2>
      {d.api?.freshness.length ? <ul>{d.api.freshness.map(m => <li key={m.symbol}>{m.symbol} · Binance · completed 4h candle close {timeLabel(m.last_close)} · {m.last_close == null ? "unavailable" : d.checked-m.last_close > 8*3_600_000 ? "cached" : "recent"}</li>)}</ul>
        : <p>No local candle freshness is available.</p>}
    </section>
  </>;
}
