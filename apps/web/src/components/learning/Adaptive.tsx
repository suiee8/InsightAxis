"use client";

import { useEffect, useState } from "react";

type Rates = { n: number; loss: number | null; win: number | null; net: number };
type Metrics = { original: Rates; adaptive: Rates; avoided: number; missed: number };
type Review = {
  id: string; symbol: string; tf: string; start: number; stream: string; tags: string[];
  confidence: number; basis: string[]; active: { similar?: number; historicalLoss?: number | null; action: string; choice: string; version: string };
  plans: Record<string, { entry: number; stop: number; target1: number; side: string }>;
  results: Record<string, { acted: boolean; net_r: number; exit?: string; reason?: string; funding_r: number | null; ambiguous?: boolean }>;
};
type Report = {
  enabled: boolean; count: number; completed: number; paused: boolean; metrics: Metrics;
  states: Record<string, { active: string; candidate: string; samples: number; overdue: number; folds: number[];
    proof?: { acted: number[]; market_counts?: Record<string, number>; gates?: Record<string, boolean> } }>;
  events: { at: number; action: string; scope: string; details: unknown }[];
  months: Record<string, Metrics>; groups: Record<string, Metrics>; reviews: Review[];
};
const base = "/api/v1/learning/quant/adaptive";
const pct = (n: number | null) => n == null ? "—" : (100*n).toFixed(1)+"%";
function rates(r: Rates) {
  return <>{r.n} trades · {pct(r.win)} wins · {pct(r.loss)} losses · {r.net.toFixed(2)}R net</>;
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
      <p>{!data.enabled ? "Worker disabled" : data.paused ? "Paused · original engine" : "Monitoring"} · {data.count} opportunities · {data.completed} completed</p>
      <p>Original · {rates(data.metrics.original)}</p>
      <p>Adaptive · {rates(data.metrics.adaptive)}</p>
      <p>{data.metrics.avoided} losses avoided · {data.metrics.missed} profitable trades skipped</p>
      <p>Simulated outcomes after costs. Totals include overlapping observations. Deployment tests use independent paper trades only.</p>
      {data.enabled && <>
      <button onClick={()=>void change(data.paused?"resume":"pause")}>{data.paused?"Resume":"Pause adaptation"}</button>{" "}
      <button onClick={()=>void change("rollback")}>Roll back all models</button>{" "}
      <button onClick={()=>void change("restore")}>Restore original and pause</button></>}
      {Object.entries(data.states).map(([key,s])=><p key={key}>
        <strong>{key.split("/").at(-1)} · {s.active.slice(0,10)}</strong> · {s.samples} independent outcomes · {s.overdue} overdue ·
        Training / calibration / validation {(s.folds??[0,0,0]).join(" / ")} (minimum 30 / 60 / 30)
        {s.candidate!=="original" && <> · Testing {s.candidate.slice(0,10)} · {s.proof?.acted.join(" vs ")} trades (100 each required) {s.proof?.market_counts && <>· {Object.entries(s.proof.market_counts).map(([symbol,n])=>symbol+" "+n+"/30").join(" · ")}</>}</>}
      </p>)}
      <details><summary>Monthly loss rates and market conditions</summary>
        {Object.entries(data.months).sort().map(([month,m])=><div key={month}>
          <strong>{month}</strong>
          {(["original","adaptive"] as const).map(k=><p key={k}>{k} <meter min={0} max={1} value={m[k].loss??0}/> {pct(m[k].loss)}</p>)}
        </div>)}
        {Object.entries(data.groups).map(([key,m])=><p key={key}>{key} · {rates(m.adaptive)} · Original loss {pct(m.original.loss)}</p>)}
      </details>
      <details><summary>Trade reviews and alternative outcomes</summary>
        {data.reviews.map(r=><details key={r.id}>
          <summary>{r.symbol} {r.tf} · {new Date(r.start).toISOString().slice(0,16)} UTC · {r.stream} · {r.active.action}</summary>
          <p>{r.plans.original?.side} · {pct(r.confidence)} confidence · {r.basis.join(" · ")}</p>
          <p>{r.active.similar ?? 0} comparable earlier trades · {pct(r.active.historicalLoss??null)} losses</p>
          <p>{r.tags.join(" · ")} · Model {r.active.version.slice(0,10)}</p>
          {Object.entries(r.results).map(([name,a])=>{
            const p=r.plans[name];
            return <p key={name}>{r.active.choice===name?"Selected · ":""}{name} {p && <>· {p.entry} entry · {p.stop} stop · {p.target1} target</>} · {a.reason??a.exit??"cash"} · {a.net_r.toFixed(2)}R {a.funding_r==null && " · incomplete funding"}{a.ambiguous && " · ambiguous"}</p>;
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
