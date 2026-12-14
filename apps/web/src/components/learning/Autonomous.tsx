"use client";

import {useEffect,useState} from "react";
import {estimate,type Development} from "@/lib/plan-quality";

type Worker={ok?:number;since?:number;stale:boolean;next?:number;failures?:number;error?:string};
type Trial={symbol:string;tf:string;captured:number;settled:number;missed:number;blocked:Record<string,string>;next_slot?:string};
type Health={
  clock:number;paused:boolean;requested?:number;workers:Record<string,Worker>;problems:string[];
  forward:{trials?:Trial[];at?:string;family?:string};
  funding:{probes?:{n:number;marks:number;changed:boolean}[]};
  batch:{day?:string;storage?:{bytes:number;limit:number};backlog?:number;handled?:number;hourly?:number;
    problems?:string[];week?:string;month?:string;backupDay?:string;context?:Record<string,number>;retryContext?:Record<string,number>};
};
type Metric={n:number;comparable:number;wins:number;losses:number;meanNet:number|null;avgWin:number|null;avgLoss:number|null;
  drawdown:number|null;belowPeak:number|null;meanCost:number|null;entryMove:number|null;stopATR:number|null;mfe:number|null;mae:number|null;
  regimes:Record<string,{n:number;meanNet:number}>;excluded:Record<string,number>};
type Coverage={bars:number;total:number;gaps:string[];funding:number;oi:number;hash:string};
type Report={ready:boolean;slot:string;digest:string;published:number;cutoff:number;start:number};
type State={health:Health;coverage:Report & {rows:Record<string,Coverage>;context:Record<string,{closeAt:number;close:number}>};
  summary:Report & {cells:Record<string,Development>;history:{at:number;n:number;version:string;drift?:number}[]};
  diagnostics:Report & {rows:Record<string,Record<"long"|"short",Metric>>}};
const base="/api/v1/learning/quant/automation/";
const stamp=(n?:number)=>n?new Date(n).toISOString().slice(0,19).replace("T"," ")+" UTC":"Pending";
const num=(n?:number|null,unit="")=>n==null?"—":n.toFixed(3)+unit;
const pct=(n?:number|null)=>n==null?"—":num(n*100,"%");
const list=(r?:Record<string,number>)=>Object.entries(r??{}).map(([k,n])=>k+" "+n).join(" · ")||"None";

export function Autonomous(){
  const [data,setData]=useState<State>();
  const [scope,setScope]=useState("BTCUSDT/1h");
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function load(){
      try{
        const [health,coverage,summary,diagnostics]=await Promise.all(["health","coverage","summary","diagnostics"].map(async key=>{
          const res=await fetch(base+key,{cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
          if(!res.ok)throw Error();
          return res.json();
        }));
        if(summary.digest!==coverage.digest||summary.digest!==diagnostics.digest)throw Error();
        if(!controller.signal.aborted){setData({health,coverage,summary,diagnostics});setError("");}
      }catch{
        if(!controller.signal.aborted)setError("Automation receipts are unavailable or changing. Retrying automatically.");
      }finally{if(!controller.signal.aborted)timer=setTimeout(load,20000);}
    }
    void load();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[revision]);
  async function action(cmd:string){
    if(cmd==="pause"&&!window.confirm("Pause the registered recorder and historical updates? Missed decisions cannot be reconstructed."))return;
    setBusy(true);
    try{
      const r=await fetch(base+cmd,{method:"POST",headers:{"content-type":"application/json"},body:"{}",signal:AbortSignal.timeout(10000)});
      if(!r.ok)throw Error();
      setNotice(cmd==="refresh"?"Refresh queued for the next batch.":cmd==="pause"?"Scheduled work will pause after current jobs.":"Scheduled work will resume on its next tick.");
      setRevision(v=>v+1);
    }catch{setNotice("Unable to change local automation. Check the server and retry.");}
    finally{setBusy(false);}
  }
  if(!data||error)return <section className="evidence-panel"><h2>Autonomous learning</h2><p role="status">{error||"Checking workers…"}</p></section>;
  const {health:h,summary:s,coverage:c,diagnostics:d}=data;
  const tasks=h.forward.trials??[];
  const total=(k:"captured"|"settled"|"missed")=>tasks.reduce((a,b)=>a+b[k],0);
  const pending=total("captured")-total("settled");
  const blocked=tasks.filter(t=>Object.keys(t.blocked).length);
  const next=tasks.filter(t=>t.next_slot&&!Object.keys(t.blocked).length).map(t=>t.next_slot!).sort()[0];
  const warnings=[...h.problems,...(h.batch.problems??[])];
  const degraded=Object.values(h.workers).some(w=>w.error||w.stale)||warnings.length||blocked.length;
  const cell=s.cells?.[scope], row=c.rows?.[scope], metrics=d.rows?.[scope];
  const size=h.batch.storage;
  const probes=h.funding.probes??[];
  return <section className="evidence-panel autonomous" aria-label="Autonomous learning">
    <header><h2>Autonomous learning</h2>
      <strong data-state={h.paused||degraded?"warning":"ok"}>{h.paused?"Paused":degraded?"Needs attention":"Running"}</strong>
      <span>{stamp(h.clock)}</span></header>
    <p>Binance USD-M · Four contracts · Paper research only. Daily estimates cannot promote a policy.</p>
    <div className="auto-actions">
      <button className="mini-btn" disabled={busy} onClick={()=>void action(h.paused?"resume":"pause")}>{h.paused?"Resume":"Pause"} collection</button>
      <button className="mini-btn" disabled={busy||h.paused} onClick={()=>void action("refresh")}>Refresh historical data</button>
      <span role="status">{(h.requested??0)>(h.batch.handled??0)?"Refresh pending":notice}</span>
    </div>
    <div className="evidence-streams">{Object.entries(h.workers).map(([name,w])=><div key={name}>
      <h3>{name==="pulse"?"Closed candles":name==="batch"?"Historical updates":"Forward recorder"}</h3>
      <p>{h.paused?"Paused":w.error??(w.stale?"Heartbeat overdue":"Healthy")} · {w.failures??0} consecutive failures</p>
      <p>Last success {stamp(w.ok)}<br/>Active since {stamp(w.since)}<br/>Next check ≈ {h.paused?"Paused":stamp(w.next)}</p>
    </div>)}</div>
    <h3>Registered forward evidence</h3>
    <p>{tasks.length} studies · {blocked.length} blocked · {total("captured")} captured · {pending} pending · {total("settled")} settled · {total("missed")} missed.</p>
    <p>Next eligible slot {next?stamp(Date.parse(next)):"Pending"} · Last review {h.forward.at?stamp(Date.parse(h.forward.at)):"Pending"}</p>
    {blocked.map(t=><p key={t.symbol+t.tf}>{t.symbol} {t.tf} · {Object.entries(t.blocked).map(([k,v])=>k+" "+v).join(", ")}</p>)}
    <p>Automatic collection runs while this PC is awake and signed in. Pausing can forfeit registered decisions. Manual paper entries stay separate.</p>
    {warnings.length>0&&<p role="alert">{warnings.join(" · ")}</p>}
    <details><summary>Storage, recovery and source checks</summary>
      <p>Local research workspace {size?num(size.bytes/1048576)+" / "+Math.round(size.limit/1048576)+" MiB":"Pending"} · {h.batch.backlog??"—"} contract-days waiting.</p>
      <p>Verified archive days by stream · {list(h.batch.context)} · {Object.keys(h.batch.retryContext??{}).length} due for retry.</p>
      <p>Historical settlement marks {probes.reduce((a,b)=>a+b.marks,0)} of {probes.reduce((a,b)=>a+b.n,0)} · {probes.filter(x=>x.changed).length} responses changed for review.</p>
      <p>Journal backup {h.batch.backupDay??"Pending"} · Weekly report {h.batch.week??"Pending"} · Monthly report {h.batch.month??"Pending"}</p>
      <code>{h.forward.family}</code>
    </details>
    {s.ready&&cell&&row&&metrics?<><h3>Historical learning · {Object.keys(c.rows).length} combinations</h3>
      <p>Daily extension from {stamp(s.start)} until {stamp(s.cutoff)} exclusive. Published {stamp(s.published)} {s.slot==="previous"&&" · Previous valid snapshot"}</p>
      <label className="learning-picker">Contract and interval
        <select value={scope} onChange={e=>setScope(e.target.value)}>{Object.entries(c.rows).map(([k,r])=><option key={k} value={k}>{k} · {r.bars} added bars{r.gaps.length?" · gaps":""}</option>)}</select>
      </label>
      <p>{row.total} bars in all · {row.bars} added · {row.funding} funding events · {row.oi} open-interest observations in added contract-days.</p>
      <p>Excluded dates {row.gaps.join(", ")||"none"} · Latest observed close {c.context[scope]?.close??"—"} · {stamp(c.context[scope]?.closeAt)}</p>
      <div className="evidence-streams">{(["long","short"] as const).map(side=>{
        const m=metrics[side],v=cell.sides[side];
        const e=m.meanCost==null?null:estimate(v,2,m.meanCost);
        return <div key={side}><h3>{side==="long"?"Long":"Short"} · 2R</h3>
          <p>All resolved barriers · n={v.n} · {pct(v.priorShare)} prior<br/>TP1 {pct(v.p)} · 95% interval {v.interval.map(pct).join(" to ")}</p>
          {e?<p>Net estimate {num(e.net,"R")} · 95% interval {e.bound.map(n=>num(n,"R")).join(" to ")} using recent mean costs and known historical carry.</p>:<p>Awaiting resolved barriers for an updated cost estimate.</p>}
          <p>Daily extension · {m.wins} wins / {m.losses} losses · {m.comparable} with funding. Mean net {num(m.meanNet,"R")}.</p>
          <p>Exclusions · {list(m.excluded)}</p>
          <details><summary>Execution and regime diagnostics</summary>
            <p>Mean win {num(m.avgWin,"R")} · Mean loss {num(m.avgLoss,"R")} · Drawdown {num(m.drawdown,"R")} · Below peak {num(m.belowPeak,"R")}</p>
            <p>Favourable excursion {num(m.mfe,"R")} · Adverse {num(m.mae,"R")} · Entry move {num(m.entryMove,"R")} · Stop {num(m.stopATR," ATR")} · Costs {num(m.meanCost,"R")}</p>
            {Object.entries(m.regimes).map(([k,v])=><p key={k}>{k} · n={v.n} · {num(v.meanNet,"R")}</p>)}
          </details>
        </div>;
      })}</div>
      <details><summary>Version history and sources</summary>
        <p>{cell.source} · {stamp(cell.start)} to {stamp(s.cutoff)} · Input <code>{row.hash}</code></p>
        {s.history.map(x=><p key={x.version}>{stamp(x.at)} · {x.n} new-period directional observations · Max probability change {pct(x.drift)} · <code>{x.version}</code></p>)}
      </details></>:<p>No verified extension yet. The pinned baseline remains available.</p>}
  </section>;
}
