"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { PAPER_ONLY } from "@/components/EdgeStatus";
import { Provenance } from "@/components/phase12/Provenance";
import { SourceScope } from "@/components/phase12/SourceScope";
import { usePhase12 } from "@/components/phase12/usePhase12";
import { pctLabel, timeLabel, type Activity, type Phase12Index, type Provenance as Receipt } from "@/lib/phase12";

const LayoutStudio = dynamic(() => import("./LayoutStudio").then((module) => module.LayoutStudio), { ssr: false });
const LedgerView = dynamic(() => import("./LedgerView").then((module) => module.LedgerView), { ssr: false });
const SavedAnalyses = dynamic(() => import("./SavedAnalyses").then((module) => module.SavedAnalyses), { ssr: false });

const tabs = ["Live paper", "Replayed", "Backtest"] as const;
type Tab = typeof tabs[number];
const latest = (items: Receipt[]) => Math.max(0, ...items.map((run) => run.updated ?? 0)) || null;
const ignoreCalibration = () => {};

function ForwardCounts({ counts }: { counts: Phase12Index["forward_eligibility"] }) {
  return <section className="evidence-panel" aria-labelledby="forward-counts">
    <h2 id="forward-counts">Which verdicts qualify for the forward clock?</h2>
    {counts ? <>
      <Provenance receipt={counts.meta} />
      <dl className="phase12-measures">
        {Object.entries({
          "Recorded verdicts": counts.meta.n, "Eligible for evidence tracking": counts.eligible,
          "Eligible positions enrolled": counts.enrolled, "No trade": counts.no_trade,
          "Below 4h": counts.below_4h, "No valid plan or fingerprint": counts.invalid_plan,
          "Unsupported timeframe": counts.unsupported,
        }).map(([label, n]) => <div key={label}><dt>{label}</dt><dd>{n?.toLocaleString("en-US") ?? "Unrecorded"}</dd></div>)}
      </dl>
      <p className="ai-sub">This count screens the recorded verdicts for a valid plan on a supported interval of at least 4h. Enrollment also uses the existing freshness and risk checks. Each excluded verdict is counted once.</p>
    </> : <p>Waiting for the local statistics service to publish the verdict counts.</p>}
  </section>;
}

function ProviderActivity({ records }: { records: Activity[] }) {
  return (
    <section className="evidence-panel" aria-labelledby="activity-title">
      <h2 id="activity-title">Engine and provider activity</h2>
      <p className="ai-sub">Recorded prospective verdicts. This count includes verdicts without a tracked paper position.</p>
      {records.length ? <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Provider and engine activity">
        <table className="ai-table">
          <thead><tr><th scope="col">Source and engine</th><th scope="col">Verdicts</th><th scope="col">Plans</th><th scope="col">No-trade</th><th scope="col">Saved reasons</th></tr></thead>
          <tbody>{records.map((row) => <tr key={`${row.provider}:${row.model}:${row.fingerprint}`}>
            <th scope="row">{row.provider}{row.model ? ` · ${row.model}` : ""}<small className="phase12-cell-line">{row.source} · {timeLabel(row.first)} – {timeLabel(row.last)} · {row.fingerprint ?? "Fingerprint unrecorded"}</small></th>
            <td>{row.n}</td><td>{row.plans}{row.n >= 30 ? ` (${pctLabel(row.plans / row.n)})` : " · share awaiting 30"}</td>
            <td>{row.no_trade}{row.n >= 30 ? ` (${pctLabel(row.no_trade / row.n)})` : " · share awaiting 30"}</td>
            <td>{Object.entries(row.reasons).map(([reason, n]) => `${reason} (${n})`).join(" · ") || "No no-trade verdicts"}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p>No verdict activity is recorded in the eligible live window.</p>}
    </section>
  );
}

export function CollectionHub() {
  const { data, error, retry } = usePhase12("?view=collection");
  const firstScope = data?.defaultPage ?? null;
  const [tab, setTab] = useState<Tab>("Replayed");
  const [market, setMarket] = useState("");
  const [timeframe, setTimeframe] = useState("4h");
  const [open, setOpen] = useState<"ledger" | "saved" | "layouts" | null>(null);
  const index = data?.index;
  const replays = index?.replays ?? [];
  const markets = [...new Set(replays.map((run) => run.symbol).filter((value): value is string => Boolean(value)))].sort();
  const symbol = market || (markets.includes("BTC/USDT") ? "BTC/USDT" : markets[0] ?? "");
  const picked = replays.find((run) => run.symbol === symbol && run.timeframe === timeframe);
  const counts: Record<Tab, string> = {
    "Live paper": index ? `${index.paper.n ?? 0} resolved · ${index.paper.open ?? 0} open` : "Awaiting statistics",
    "Replayed": index ? `${replays.length} saved scopes · ${replays.reduce((n, run) => n + (run.n ?? 0), 0).toLocaleString()} trades` : "Awaiting statistics",
    "Backtest": index ? `${index.backtests.length} eligible saved runs` : "Awaiting statistics",
  };
  const updated: Record<Tab, number | null> = { "Live paper": index?.paper.updated ?? null,
    "Replayed": latest(replays), "Backtest": latest(index?.backtests ?? []) };
  return (
    <section id="market-research" className="collection-wrap phase12-page" aria-labelledby="market-research-title">
      <header className="page-intro">
        <h2 id="market-research-title" className="page-title" data-build="title"><span data-sample>Saved</span> <em data-sample>research</em></h2>
        <p>{PAPER_ONLY}. <Link href="/evidence#validation" prefetch={false}>See the registered validation criteria.</Link></p>
      </header>
      <div className="collection-hud" aria-label="Collection populations">
        {tabs.map((source) => <button key={source} type="button" className="hud-card" aria-pressed={tab === source}
          data-active={tab === source} onClick={() => setTab(source)}>
          <span className="hud-card-title">{source}</span><strong>{counts[source]}</strong>
          <span className="hud-card-meta">Last updated {timeLabel(updated[source])}</span>
        </button>)}
      </div>
      <section aria-label={`${tab} source`}>
        {error ? <p role="alert">{error} <button type="button" className="button mini-btn" onClick={retry}>Retry</button></p> : null}
        {!index && !error ? <p className="ai-sub" role="status">{data ? "The collection needs at least one saved replay, backtest, or paper record and a stats publication." : "Loading precomputed collection statistics…"} {data && <Link href="/status">Check statistics status</Link>}</p> : null}
        {index && tab === "Replayed" ? (
          <>
            <div className="phase12-filters">
              <label>Archived market{" "}<select value={symbol} onChange={(event) => setMarket(event.target.value)}>
                {!markets.length && <option value="">No stored scopes</option>}
                {markets.map((name) => <option key={name}>{name}</option>)}
              </select></label>
              <label>Replay timeframe{" "}<select value={timeframe} onChange={(event) => setTimeframe(event.target.value)}><option>4h</option><option>1d</option></select></label>
              <Link className="button mini-btn" href="/evidence#market-evidence" prefetch={false}>Replay and archive evidence</Link>
            </div>
            {picked ? <SourceScope key={picked.id} receipt={picked} combined={index.replay_groups} initial={firstScope?.meta.id === picked.id ? firstScope : null} /> : <p className="ai-empty">No verified full-window replay is saved for this selection.</p>}
          </>
        ) : null}
        {index && tab === "Live paper" ? <><ForwardCounts counts={index.forward_eligibility} /><SourceScope key="paper" receipt={index.paper} /><ProviderActivity records={index.activity} /></> : null}
        {index && tab === "Backtest" ? (
          <section className="evidence-panel" aria-label="Backtest history">
            <h2>Saved backtest runs</h2>
            <p>Each run keeps its own strategy, inputs, window, and portfolio metrics.</p>
            {index.backtests.length ? index.backtests.map((run) => <article className="phase12-run" key={run.id}>
              <h3>{run.symbol} · {run.timeframe} · {run.strategy}</h3><Provenance receipt={run} />
              {(run.n ?? 0) < index.minimum ? <p>{run.n ?? "Unknown"} of {index.minimum} resolved.</p> : null}
              <Link href="/backtest">Open Backtest tools</Link>
            </article>) : <p className="ai-empty">No saved backtest has a recorded window outside the sealed period. <Link href="/backtest">Open Backtest</Link></p>}
          </section>
        ) : null}
      </section>
      <div className="phase12-filters" aria-label="Collection tools">
        {([["ledger", "Recorded verdicts"], ["saved", "Saved analyses"], ["layouts", "Chart layouts"]] as const).map(([key, label]) => (
          <button key={key} type="button" className="button mini-btn" aria-pressed={open === key} onClick={() => setOpen(open === key ? null : key)}>{label}</button>
        ))}
      </div>
      {open === "ledger" ? <LedgerView onCalibration={ignoreCalibration} /> : open === "saved" ? <SavedAnalyses /> : open === "layouts" ? <LayoutStudio /> : null}
    </section>
  );
}
