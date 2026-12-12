"use client";

import { useEffect, useState } from "react";
import { positionItems, sizeFor, type Candidate, type PaperPlan } from "@/lib/perp-plan";
import { useVerdictOverlay } from "@/lib/verdict-overlay-store";

const fmt = (n?:number|null) => n == null || !Number.isFinite(n) ? "Unavailable" : n.toLocaleString("en-US",{maximumFractionDigits:8});
const percent = (n?:number|null) => n == null ? "Unavailable" : fmt(n*100)+"%";
const stamp = (t:number) => new Date(t).toISOString().slice(0,16).replace("T"," ")+" UTC";
const base = "/api/v1/learning/quant/";
type RecordRow = Pick<PaperPlan,"symbol"|"timeframe"|"id"> & {decision:string; tracked:number};

export function PerpPlanPanel({plan:p,chart}:{plan:PaperPlan;chart:string}) {
  const [preview,setPreview]=useState("");
  const [logged,setLogged]=useState("");
  const [journal,setJournal]=useState<RecordRow[]|null>(null);
  const [risk,setRisk]=useState({account:"",pct:"0.5"});
  useEffect(()=>{
    try {
      const r=JSON.parse(localStorage.getItem("ia.risk.v1")??"null");
      if(r?.account && r.pct) setRisk({account:r.account,pct:r.pct});
    } catch { /* Private mode */ }
  },[]);
  useEffect(()=>{
    let cancelled=false;
    fetch(base+"journal",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(rows=>{
      if(!cancelled) setJournal(rows);
    }).catch(()=>undefined);
    return ()=>{cancelled=true;};
  },[logged]);
  const ctx=p.context;
  const selected=p.chosen;
  function toggle(row:Candidate) {
    const show=preview!==row.id;
    setPreview(show?row.id:"");
    const overlay=show?[...p.overlay.filter(i=>i.group!=="position"),...positionItems(row,p.asOf,true)]:p.overlay;
    useVerdictOverlay.getState().show(chart,overlay,p.asOf);
  }
  async function track(){
    setLogged("Saving…");
    const r=await fetch(base+"track/"+p.id,{method:"POST",headers:{"content-type":"application/json"},body:"{}"}).catch(()=>null);
    setLogged(r?.ok?"Logged":"Unavailable. Analyze again.");
  }
  return <section className="vd-ov" style={{overflowWrap:"anywhere"}} aria-label="Perpetual paper analysis">
    <strong>Unvalidated: paper trading only</strong>
    <h3>{p.verdict} · {p.timeframe}</h3>
    <p>{p.reasons.join(" ")}</p>
    <h3>Why this plan</h3>
    <p>Context only · {p.trend} trend, {p.regime} ADX regime. ATR {fmt(p.atr)}. Forecast volatility {percent(p.sigma)}.
      {!selected && " Target probability and expected net R are unavailable. No position to invalidate."}</p>
    <p>Key levels {p.levels.slice(0,6).map(fmt).join(" · ")||"unavailable"}</p>
    <p>Funding {percent(ctx.funding_rate)} · Open interest {fmt(ctx.open_interest)} · Long/short accounts {fmt(ctx.long_short)} · Taker imbalance {percent(ctx.taker)}</p>
    {p.symbol.startsWith("XA") && <p>Underlying session {p.offHours==null?"unavailable":p.offHours?"off-hours":"open"} · {p.calendar}. The perpetual trades continuously.</p>}
    {selected && <>
      <p>Invalidated at stop {fmt(selected.stop)}. Size {fmt(sizeFor(selected,+risk.account,+risk.pct,ctx))} contracts.</p>
      <label>Account USDT <input type="number" min="0" value={risk.account} onChange={e=>setRisk({...risk,account:e.target.value})}/></label>
      <label>Risk % <input type="number" min="0" max="1" step=".05" value={risk.pct} onChange={e=>setRisk({...risk,pct:e.target.value})}/></label>
    </>}
    <button type="button" className="mini-btn" disabled={!p.saved || logged==="Logged" || logged==="Saving…"} onClick={()=>void track()}>
      {logged || (p.saved ? "Log "+p.verdict.toLowerCase()+" to paper journal" : "Tracking unavailable")}
    </button>
    <details><summary>Paper journal</summary>
      {journal?.map(r=><p key={r.id}>{stamp(r.tracked)} · {r.symbol} {r.timeframe} · {r.decision}</p>)??"Unavailable"}
      {journal?.length===0 && "No entries yet."}
    </details>
    <details open><summary>Plan ladder · {p.candidates.length}</summary>
      {p.candidates.map(row=><section className="vd-ov" key={row.id}>
        <strong>{row.side} · {row.kind} {fmt(row.entry)}</strong> · Stop {fmt(row.stop)}
        <p>{row.targets.map((t,i)=>"TP"+(i+1)+" "+fmt(t)+" ("+row.rr[i]!.toFixed(2)+"R)").join(" · ")}</p>
        <p>Cost share {percent(row.costShare)} · {row.score ?
          "Target probability "+percent(row.score.probability)+" ("+row.score.interval.map(percent).join("–")+") · Net R "+fmt(row.score.expected)+" ("+row.score.bound.map(fmt).join(" to ")+") · n "+row.score.n :
          "Probability and net R unavailable"}</p>
        {row.reasons.length>0 && <p>Rejected · {row.reasons.join(" · ")}</p>}
        {selected?.id!==row.id && <button type="button" className="mini-btn" aria-pressed={preview===row.id} onClick={()=>toggle(row)}>
          {preview===row.id?"Hide preview":"Preview levels"}</button>}
      </section>)}
    </details>
    <details><summary>Model status</summary>
      {p.models.map(m=><p key={m.model}><strong>{m.model} · {m.status}</strong> {m.reason}</p>)}
    </details>
    <details><summary>Evidence and costs</summary>
      <p>{p.source} · {p.symbol} · {p.n} bars from {stamp(p.start)} through {stamp(p.asOf)} (open times). Observed {stamp(p.observed)}.</p>
      <p>Per side · 10 bp fee + 2 bp slippage. Cost share uses TP1 before funding. Volume nodes use bar volume at typical price.</p>
      <p>Input {p.hash} · Engine {p.fingerprint} · Report {p.report??"unavailable"}</p>
    </details>
  </section>;
}
