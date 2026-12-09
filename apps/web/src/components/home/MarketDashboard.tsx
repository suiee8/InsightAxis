"use client";

import Link from "next/link";
import { ACTIVE_MARKETS } from "@/lib/markets";
import { PUBLIC_MODE } from "@/lib/config";
import { MIN_PHASE12_SAMPLE, numberLabel, timeLabel, type ReferenceSnapshot, type ScopeSummary } from "@/lib/phase12";
import { useResource } from "@/lib/use-resource";
import { usePhase12 } from "@/components/phase12/usePhase12";
import { EquityChart } from "@/components/phase12/Series";
import { Provenance } from "@/components/phase12/Provenance";

type Quote = { last: number; change_pct: number | null; ts: number; delayed: boolean };
type Notice = { id: number; ts: number; title: string; symbol: string };
const quoteIds = new URLSearchParams({ ids: ACTIVE_MARKETS.map(m => m.venue+":"+m.symbol).join(",") });
const demo = PUBLIC_MODE === "demo";

export function MarketDashboard() {
  const quotes = useResource<{quotes:Record<string,Quote>;fetched_at:number}>("/api/v1/quotes?"+quoteIds,30_000);
  const refs = useResource<ReferenceSnapshot>("/api/phase12?view=reference");
  const notices = useResource<{events:Notice[]}>(demo ? null : "/api/v1/alerts/events?limit=5");
  const published = usePhase12("?view=evidence");
  const index = published.data?.index;
  const watch = index?.watches.filter(w => w.enabled) ?? [];
  const active = watch.flatMap(w => w.started_at == null ? [] : [w.started_at]);
  const start = active.length ? Math.min(...active) : null;
  const paper = useResource<ScopeSummary>(index?.paper?.id ? `/api/phase12?scope=${encodeURIComponent(index.paper.id)}&view=summary` : null);
  const actual = paper.data?.stress["1x"];
  const replay = published.data?.defaultScope;
  const expected = replay?.stress["1x"];
  return <>
    <section className="evidence-panel" aria-labelledby="markets-title">
      <h2 id="markets-title">Markets and engine read</h2>
      {quotes.error ? <p role="alert">The market quote service is unavailable. <button className="button mini-btn" onClick={quotes.retry}>Retry quotes</button></p> : null}
      {refs.error ? <p role="alert">Published engine reads are unavailable. <button className="button mini-btn" onClick={refs.retry}>Retry engine reads</button></p> : null}
      <div className="status-grid">{ACTIVE_MARKETS.map(m => {
        const q = quotes.data?.quotes[m.venue+":"+m.symbol];
        const r = refs.data?.rows.find(r => r.symbol === m.symbol);
        const age = q && quotes.data && q.ts > 0 ? Math.max(0,Math.floor((quotes.data.fetched_at-q.ts)/1000)) : null;
        return <article key={m.id} className="panel status-card">
          <h3><Link href={`/atlas/${m.id}`}>{m.name}</Link></h3>
          <p>{demo ? "Demo snapshot" : "Binance"} · USDT {m.marketType === "perp" ? "perpetual" : "spot"}</p>
          <p>Last price {q ? numberLabel(q.last) + " USDT" : (quotes.data || quotes.error ? "unavailable" : "loading")}</p>
          {q ? <p>24h change {q.change_pct == null ? "unavailable" : numberLabel(q.change_pct)+"%"} · quote {timeLabel(q.ts || null)}{age != null ? ` · ${age} s old when fetched` : ""}{q.delayed ? " · delayed" : ""}</p> : null}
          {r ? <div className="ai-sub"><p>Regime {r.regime} · volatility percentile {r.volatility_percentile == null ? "unrecorded" : numberLabel(r.volatility_percentile,1)}</p>
            <p>Last descriptive read {timeLabel(refs.data?.checked_at)}{r.stale ? " · cached" : ""}</p>
            <Provenance receipt={r.meta} compact /></div> : <p className="ai-sub">No published descriptive read for this market.</p>}
        </article>;
      })}</div>
    </section>
    <section className="evidence-panel" aria-labelledby="paper-progress">
      <h2 id="paper-progress">Paper tracking</h2>
      {published.error ? <p role="alert">Paper statistics could not load. <button className="button mini-btn" onClick={published.retry}>Retry</button></p> :
        index ? <p>{watch.length} active watches · first started {timeLabel(start)} · open positions {index.paper.open ?? "unrecorded"} · last publication {timeLabel(index.updated)}</p>
          : <p>{published.data ? "No paper statistics have been published." : "Loading saved paper statistics…"}</p>}
      {paper.error ? <p role="alert">Saved paper equity is unavailable. <button className="button mini-btn" onClick={paper.retry}>Retry</button></p> : null}
      <div className="phase12-visuals">
        {paper.data && actual && actual.resolved >= MIN_PHASE12_SAMPLE ? <div>
          <Provenance receipt={paper.data.meta} compact /><EquityChart values={actual.equity_r} label="Paper equity after costs (R)" />
        </div> : <p>Paper equity needs {MIN_PHASE12_SAMPLE} resolved trades.</p>}
        {replay && expected && expected.resolved >= MIN_PHASE12_SAMPLE ? <div>
          <Provenance receipt={replay.meta} compact /><EquityChart values={expected.equity_r} label="Historical replay reference after costs (R)" />
        </div> : <p>No replay reference with {MIN_PHASE12_SAMPLE} resolved trades was published.</p>}
      </div>
      <p className="ai-sub">Paper and replay populations cover different periods. The replay describes archived outcomes and does not forecast returns.</p>
      {!demo ? <Link className="button mini-btn" href="/evidence#forward-paper">Start paper logging</Link> : null}
    </section>
    <section className="evidence-panel" aria-labelledby="recent-alerts">
      <h2 id="recent-alerts">Recent alerts</h2>
      {demo ? <p>Alert delivery is disabled in demo mode.</p> : notices.error ? <p role="alert">The alert service is unavailable. <button className="button mini-btn" onClick={notices.retry}>Retry alerts</button></p>
        : notices.data ? notices.data.events.length ? <ul>{notices.data.events.map(n=><li key={n.id}>{n.title} · {n.symbol} · {timeLabel(n.ts)}</li>)}</ul> : <p>No recent alerts.</p>
          : <p role="status">Loading recent alerts…</p>}
    </section>
  </>;
}
