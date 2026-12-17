"use client";

import { useEffect, useState } from "react";

type Rates = {
  n: number; loss: number | null; win: number | null; net: number;
  costs?: { n: number; gross: number; execution: number; funding: number; erased: number; losingTargets: number; overRisk?: number; maxCost?: number | null };
};
type Metrics = { original: Rates; adaptive: Rates; sameDecisions?: boolean; avoided: number; missed: number };
const sources = { paper: "Forward paper trades", history: "Imported history", live: "Dashboard simulations" };
type Source = keyof typeof sources;
type WindowTotals = { fills: number; net: number; stress: number | null };
type PaperWindows = { count: number; original: WindowTotals; adaptive: WindowTotals; sameDecisions: boolean };
type Stream = {
  count: number; completed: number; excluded: number; metrics: Metrics;
  markets: Record<string, Metrics>; windows?: PaperWindows;
};
type Review = {
  id: string; symbol: string; tf: string; start: number; stream: string; tags: string[];
  confidence: number; basis: string[]; active: { similar?: number; historicalLoss?: number | null; action: string; choice: string; version: string };
  lossContext?: { n: number; cost_losses: number; expired_losses: number; recovered_stops: number } | null;
  plans: Record<string, { entry: number; stop: number; target1: number; side: string }>;
  results: Record<string, { acted: boolean; net_r: number; gross_r?: number; cost_r?: number; exit?: string; reason?: string; funding_r: number | null; ambiguous?: boolean }>;
};
type Report = {
  enabled: boolean; count: number; completed: number; paused: boolean; metrics: Metrics;
  streams?: Record<Source, Stream>;
  states: Record<string, { active: string; candidate: string; samples: number; overdue: number; folds: number[];
    proof?: { acted: number[]; market_counts?: Record<string, number>; gates?: Record<string, boolean> } }>;
  events: { at: number; action: string; scope: string; details: unknown }[];
  months: Record<string, Metrics>; groups: Record<string, Metrics>; reviews: Review[];
};
const base = "/api/v1/learning/quant/adaptive";
const pct = (n: number | null) => n == null ? "—" : (100*n).toFixed(1)+"%";
function rates(r: Rates) {
  if (!r.n) return <>No eligible trades</>;
  return <>{r.n} {r.n===1?"trade":"trades"} · {pct(r.win)} wins · {pct(r.loss)} losses · {r.net.toFixed(2)}R net</>;
}

function comparison(m: Metrics) {
  if (m.sameDecisions) return <p>Original and adaptive · {rates(m.original)}</p>;
  return <><p>Original · {rates(m.original)}</p><p>Adaptive · {rates(m.adaptive)}</p></>;
}

function windowReturns(totals: WindowTotals) {
  if (!totals.fills) return <>No fills</>;
  return <>{totals.fills} {totals.fills === 1 ? "fill" : "fills"} · {totals.net.toFixed(2)}R net · {totals.stress == null
    ? "Double-cost result unavailable"
    : totals.stress.toFixed(2)+"R with fees and slippage doubled"}</>;
}

function ForwardCheck({ windows }: { windows: PaperWindows }) {
  if (!windows.count) return <p>No eligible non-overlapping paper trades yet.</p>;
  return <>
    <p><strong>{windows.count} non-overlapping {windows.count === 1 ? "window" : "windows"}</strong> · One 48-bar window at a time per market across timeframes.</p>
    {windows.sameDecisions ? <p>Original and adaptive · {windowReturns(windows.original)}</p> :
      <><p>Original · {windowReturns(windows.original)}</p><p>Adaptive · {windowReturns(windows.adaptive)}</p></>}
  </>;
}

export function PaperResults({ data }: { data: Pick<Report, "streams" | "metrics" | "count" | "completed"> }) {
  const [source, setSource] = useState<Source>("paper");
  const stream = data.streams?.[source];
  const summary = stream?.metrics ?? data.metrics;
  return <>
    {stream ? <label className="learning-picker">Results by source
      <select value={source} onChange={e => setSource(e.target.value as Source)}>
        {Object.entries(sources).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label> : <p>All sources combined</p>}
    <div aria-live="polite">
      <p>{stream?.count ?? data.count} opportunities · {stream?.completed ?? data.completed} completed
        {!!stream?.excluded && <> · {stream.excluded} excluded for ambiguous exits or missing funding</>}</p>
      {comparison(summary)}
      {summary.sameDecisions ? <p>Every adaptive decision matched the original plan.</p> :
        <p>{summary.avoided} losses avoided · {summary.missed} profitable trades skipped</p>}
      <p>These simulated totals can include overlapping trades.</p>
      {source === "paper" && stream?.windows && <ForwardCheck windows={stream.windows} />}
    </div>
    <p>Model promotion uses a separate forward test for each engine version and timeframe.</p>
    {stream && Object.keys(stream.markets).length > 0 && <details>
      <summary>Results by market</summary>
      <div className="evidence-streams">{Object.entries(stream.markets).map(([symbol,m]) =>
        <div key={symbol}><strong>{symbol}</strong>
          {comparison(m)}
        </div>)}</div>
    </details>}
    <details><summary>How costs affected the trades</summary>
      {(["original","adaptive"] as const).map(k=>{
        if(k==="adaptive" && summary.sameDecisions)return null;
        const c=summary[k].costs;
        const label=summary.sameDecisions?"Original and adaptive":k==="original"?"Original":"Adaptive";
        if(!c?.n)return <p key={k}>{label} · No complete cost records yet.</p>;
        return <p key={k}><strong>{label} · {c.n} trades</strong> · {c.gross.toFixed(2)}R gross · {c.execution.toFixed(2)}R fees and slippage · {c.funding.toFixed(2)}R funding · {(c.gross-c.execution+c.funding).toFixed(2)}R net.
          {" "}{c.erased} flat or profitable {c.erased===1?"trade became a loss":"trades became losses"}. {c.losingTargets} target {c.losingTargets===1?"hit":"hits"} lost money.
          {!!c.overRisk && c.maxCost != null && <> Fees and slippage reached 1R or more on {c.overRisk} {c.overRisk===1?"trade":"trades"}. The largest cost was {c.maxCost.toFixed(2)}R.</>}</p>;
      })}
      <p>1R is the distance from the simulated fill to the stop. A fill very close to the stop can make even a small fee many times that distance. Only complete, unambiguous outcomes are included.</p>
    </details>
  </>;
}

export function Adaptive() {
  const [data,setData] = useState<Report>();
  const [error,setError] = useState("");
  const [offset,setOffset] = useState(0);
  const [revision,setRevision] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    async function load() {
      try {
        const res = await fetch(base+"?offset="+offset,{cache:"no-store",signal:c.signal});
        if (!res.ok) throw Error();
        setData(await res.json());
        setError("");
      } catch { if (!c.signal.aborted) setError("Adaptive status unavailable."); }
    }
    void load();
    const timer=setInterval(load,60000);
    return () => { c.abort();clearInterval(timer); };
  },[offset,revision]);
  async function change(command: string) {
    try {
      const res=await fetch(base+"/"+command,{method:"POST"});
      if (!res.ok) throw Error();
      setRevision(n=>n+1);
    } catch { setError("Control failed. Check the API connection."); }
  }
  return <section className="evidence-panel">
    <h2>Adaptive recommendations</h2>
    {error && <p role="alert">{error}</p>}
    {data && <>
      <p>{!data.enabled ? "Worker disabled" : data.paused ? "Paused · original engine" : "Monitoring"}</p>
      <PaperResults data={data} />
      <details><summary>When a model can replace the current one</summary>
        <p>Each market needs at least 30 challenger trades. The new model must beat the active model in every market after costs and with fees and slippage doubled.</p>
        <p>Both chronological halves of each market’s paper test must make money under both cost assumptions. Skipped opportunities count as zero. Checks for drawdown, forecast accuracy and statistical uncertainty also apply.</p>
      </details>
      {data.enabled && <>
      <button onClick={()=>void change(data.paused?"resume":"pause")}>{data.paused?"Resume":"Pause adaptation"}</button>{" "}
      <button onClick={()=>void change("rollback")}>Roll back all models</button>{" "}
      <button onClick={()=>void change("restore")}>Restore original and pause</button></>}
      {Object.entries(data.states).map(([key,s])=><p key={key}>
        <strong>{key.split("/").at(-1)} · {s.active.slice(0,10)}</strong> · {s.samples} independent outcomes · {s.overdue} overdue ·
        Training / calibration / validation {(s.folds??[0,0,0]).join(" / ")} (minimum 30 / 60 / 30)
        {s.candidate!=="original" && <> · Testing {s.candidate.slice(0,10)} · {s.proof?.acted.join(" vs ")} trades (100 each required) {s.proof?.market_counts && <>· {Object.entries(s.proof.market_counts).map(([symbol,n])=>symbol+" "+n+"/30").join(" · ")}</>}</>}
      </p>)}
      <details><summary>Monthly loss rates and market conditions · All sources</summary>
        {Object.entries(data.months).sort().map(([month,m])=><div key={month}>
          <strong>{month}</strong>
          {(["original","adaptive"] as const).map(k=><p key={k}>{k} <meter min={0} max={1} value={m[k].loss??0}/> {pct(m[k].loss)}</p>)}
        </div>)}
        {Object.entries(data.groups).map(([key,m])=><p key={key}>{key} · {rates(m.adaptive)} · Original loss {pct(m.original.loss)}</p>)}
      </details>
      <details><summary>Trade reviews and alternative outcomes · All sources</summary>
        {data.reviews.map(r=><details key={r.id}>
          <summary>{r.symbol} {r.tf} · {new Date(r.start).toISOString().slice(0,16)} UTC · {r.stream} · {r.active.action}</summary>
          <p>{r.plans.original?.side} · {pct(r.confidence)} confidence · {r.basis.join(" · ")}</p>
          <p>{r.active.similar ?? 0} comparable earlier trades · {pct(r.active.historicalLoss??null)} losses</p>
          {!!r.lossContext?.n && <p>Earlier outcomes · {r.lossContext.cost_losses} losses due to costs or funding · {r.lossContext.expired_losses} losses at expiry · {r.lossContext.recovered_stops} stops followed by a target hit. Counts can overlap.</p>}
          <p>{r.tags.join(" · ")} · Model {r.active.version.slice(0,10)}</p>
          {Object.entries(r.results).map(([name,a])=>{
            const p=r.plans[name];
            return <p key={name}>{r.active.choice===name?"Selected · ":""}{name} {p && <>· {p.entry} entry · {p.stop} stop · {p.target1} target</>} · {a.reason??a.exit??"cash"}
              {a.acted && a.gross_r!=null && a.cost_r!=null && <> · {a.gross_r.toFixed(2)}R gross · {a.cost_r.toFixed(2)}R fees and slippage</>}
              {a.acted && a.funding_r!=null && <> · {a.funding_r.toFixed(2)}R funding</>}
              {a.funding_r==null?" · incomplete funding":<> · {a.net_r.toFixed(2)}R net</>}{a.ambiguous && " · ambiguous"}</p>;
          })}
        </details>)}
        <button disabled={!offset} onClick={()=>setOffset(offset-10)}>Newer</button>{" "}
        <button disabled={offset+10>=data.completed} onClick={()=>setOffset(offset+10)}>Older</button>
      </details>
      <details><summary>Training and deployment history</summary>
        {data.events.map((e,i)=><details key={i}><summary>{new Date(e.at).toISOString().slice(0,16)} UTC · {e.scope} · {e.action}</summary><code>{JSON.stringify(e.details)}</code></details>)}
      </details>
    </>}
  </section>;
}
