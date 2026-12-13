"use client";

import { useEffect, useState } from "react";
import { positionItems, sizeFor, type Candidate, type PaperPlan } from "@/lib/perp-plan";
import { savedRisk } from "./PositionRisk";
import { useVerdictOverlay } from "@/lib/verdict-overlay-store";

const fmt = (n?:number|null) => n == null || !Number.isFinite(n) ? "Unavailable" : n.toLocaleString("en-US",{maximumFractionDigits:8});
const percent = (n?:number|null) => n == null ? "Unavailable" : fmt(n*100)+"%";
const stamp = (t:number) => new Date(t).toISOString().slice(0,16).replace("T"," ")+" UTC";
const base = "/api/v1/learning/quant/";
type RecordRow = Pick<PaperPlan,"symbol"|"timeframe"|"id"> & {decision:string; tracked:number};

export function PerpPlanPanel({plan:p,chart}:{plan:PaperPlan;chart:string}) {
  const [preview,setPreview]=useState(p.preview?.id??"");
  const [manual,setManual]=useState<{n:number;total:number;mean:number|null;meanInterval:number[]|null;hitRate:number|null;interval:number[]|null;
    recent:{id:string;symbol:string;timeframe:string;side:string;captured:number;result:null|{exit:string;net_r:number|null;ambiguous:boolean}}[];
    calibration:{n:number;expected:number;observed:number;interval:number[]}[]; attribution:Record<string,number>}|null>(null);
  const [message,setMessage]=useState("");
  const active=p.candidates.find(c=>c.id===preview);
  useEffect(()=>{
    let done=false;
    const refresh=()=>fetch(base+"manual",{cache:"no-store"}).then(r=>r.ok?r.json():null)
      .then(m=>{if(!done && m?.stream==="MANUAL")setManual(m)}).catch(()=>undefined);
    void refresh();
    const timer=setInterval(()=>{if(!document.hidden)void refresh()},60000);
    return ()=>{done=true;clearInterval(timer)};
  },[message]);
  async function paper() {
    if(!active || !p.saved)return;
    setMessage("Saving…");
    const res=await fetch(base+"manual/"+p.id+"/"+active.id,{method:"POST",headers:{"content-type":"application/json"},body:"{}"}).catch(()=>null);
    setMessage(res?.ok?"Manual paper trade logged":res?.status===409?"Preview expired. Analyze again.":"Unable to save preview.");
  }
  const [logged,setLogged]=useState("");
  const [journal,setJournal]=useState<RecordRow[]|null>(null);
  const [risk,setRisk]=useState(savedRisk);
  useEffect(()=>{
    let cancelled=false;
    fetch(base+"journal",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(rows=>{
      if(!cancelled) setJournal(rows);
    }).catch(()=>undefined);
    return ()=>{cancelled=true;};
  },[logged]);
  const ctx=p.context;
  const selected=active;
  function toggle(row:Candidate) {
    const show=preview!==row.id;
    setMessage("");
    setPreview(show?row.id:"");
    const context=p.overlay.filter(i=>i.group!=="position");
    const overlay=show?[...context,...positionItems(row,p.asOf,true)]:context;
    useVerdictOverlay.getState().show(chart,overlay,p.asOf);
  }
  async function track(){
    setLogged("Saving…");
    const r=await fetch(base+"track/"+p.id,{method:"POST",headers:{"content-type":"application/json"},body:"{}"}).catch(()=>null);
    setLogged(r?.ok?"Logged":"Unavailable. Analyze again.");
  }
  return <section className="vd-ov" style={{overflowWrap:"anywhere"}} aria-label="Perpetual paper analysis">
    <strong>Unvalidated: paper trading only</strong>
    <h3>{p.reasons[0]?.startsWith("No trade")?p.reasons[0]:p.verdict} · {p.timeframe}</h3>
    <p>{p.reasons.filter(reason=>!reason.startsWith("No trade")).join(" ")}</p>
    {p.preview?.base?.bound && <p>Best historical lower bound {fmt(p.preview.base.bound[0])} R after costs · {p.preview.base.matched} comparable outcomes.</p>}
    {p.geometry && <p>Structure and volatility checks · {p.geometry.feasible} of {p.geometry.tested} setups passed price and cost checks.
      {" "}Minimum stop at the reference price {fmt(p.geometry.volatilityFloorATR)} ATR. These checks do not establish an edge.</p>}
    {p.replays?.map(r=><details key={r.trial}>
      <summary>{r.pairs} comparable pairs · through {new Date(r.end-1).toISOString().slice(0,10)} UTC</summary>
      <p>{r.bars} continuous bars · {r.days} occupied days · {r.folds.join(" / ")} pairs by block.</p>
      <p>Reference / volatility-stop fills {r.fills.join(" / ")} · Guarded fills {r.guarded} · Funded active windows {r.funded} of {r.active}.</p>
      <p>{r.blockers.join(". ")}</p>
      <p>Replay {r.trial}</p>
    </details>)}
    <h3>Market context</h3>
    <p>Context only · {p.trend} trend, {p.regime} ADX regime. ATR {fmt(p.atr)}. EWMA volatility over 48 bars {percent(p.sigma)} from {p.ewmaDays} complete UTC days of 5m returns.</p>
    <p>Key levels {p.levels.slice(0,6).map(fmt).join(" · ")||"unavailable"}</p>
    <p>Funding {percent(ctx.funding_rate)} · Open interest {fmt(ctx.open_interest)} · Long/short accounts {fmt(ctx.long_short)} · Taker imbalance {percent(ctx.taker)}</p>
    {p.symbol.startsWith("XA") && <p>Underlying session {p.offHours==null?"unavailable":p.offHours?"off-hours":"open"} · {p.calendar}. The perpetual trades continuously.</p>}
    {selected && <>
      <h3>Preview · {selected.side} · {selected.multiple}R</h3>
      <p>Reference {fmt(selected.entry)} · Stop {fmt(selected.stop)} · TP1 {fmt(selected.targets[0])}</p>
      <p>Stop distance {fmt(Math.abs(selected.entry-selected.stop))} USDT · Required volatility distance {p.sigma ? fmt(selected.entry*p.sigma)+" USDT" : "unavailable"} (daily EWMA scaled to 48 bars at a constant variance rate).</p>
      <p>Historical hit rate {percent(selected.base?.probability)} · Breakeven {percent(selected.breakeven)} before funding.</p>
      <p>Estimated size {fmt(sizeFor(selected,+risk.account,+risk.pct,ctx))} contracts. Funding and gaps can exceed planned risk.</p>
      <label>Account USDT <input type="number" min="0" value={risk.account} onChange={e=>setRisk({...risk,account:e.target.value})}/></label>
      <label>Risk % <input type="number" min="0" max="1" step=".05" value={risk.pct} onChange={e=>setRisk({...risk,pct:e.target.value})}/></label>
    </>}
    {active && <section className="vd-ov">
      <strong>MANUAL · discretionary, not an engine verdict</strong>
      <p>Paper only. Fill at the next open after your click. Recenter the same ATR distances on that fill. Exit at TP1, stop or 48 bars. Results are in R.</p>
      <button className="vd-run" type="button" disabled={!p.saved || message==="Saving…" || message==="Manual paper trade logged"} onClick={()=>void paper()}>Paper-trade this preview</button>
      <p role="status">{p.saved?message:"Tracking unavailable"}</p>
    </section>}
    <details><summary>My discretionary results · {manual?.total??"—"}</summary>
      {manual && <>
        <p>{manual.n} comparable · Mean net {fmt(manual.mean)} R {manual.meanInterval ? "(95% block interval "+manual.meanInterval.map(fmt).join(" to ")+")" : "· Interval needs 30 occupied days"}</p>
        <p>TP1 {percent(manual.hitRate)} {manual.interval && " (95% Wilson "+manual.interval.map(percent).join("–")+")"}</p>
        <p>Ambiguous and funding-incomplete results stay out of this summary. Overlapping decisions may be correlated.</p>
        {manual.calibration.map((b,i)=><p key={i}>Calibration · n {b.n} · Estimated {percent(b.expected)} · Observed {percent(b.observed)} ({b.interval.map(percent).join("–")})</p>)}
        {Object.entries(manual.attribution).map(([label,count])=><p key={label}>{label.replaceAll("_"," ")} · {count}</p>)}
        {manual.recent.map(r=><p key={r.id}>{stamp(r.captured)} · {r.symbol} {r.timeframe} {r.side} · {r.result ? (r.result.exit??"invalid fill")+" · "+fmt(r.result.net_r)+" R"+(r.result.ambiguous?" · ambiguous":""):"Pending settlement"}</p>)}
      </>}
    </details>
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
        <p>Cost share {percent(row.costShare)} · Breakeven p* {percent(row.breakeven)}</p>
        {row.base ? <>
          <p>Historical TP1 {percent(row.base.probability)} {row.base.interval && "("+row.base.interval.map(percent).join("–")+")"} · n {row.base.n}</p>
          <p>{row.base.reason}</p>
          <p>Mean net R {fmt(row.base.expected)} {row.base.bound && "("+row.base.bound.map(fmt).join(" to ")+")"} · n {row.base.matched}</p>
          <details><summary>Historical evidence</summary>
            <p>Comparable outcomes by fold {row.base.comparableByFold?.join(" / ") ?? "unavailable"} · Ambiguous exits {fmt(row.base.ambiguous)} · Missing funding {fmt(row.base.missingFunding)}. Exclusions can overlap.</p>
            <p>Mean fee and slippage cost {fmt(row.base.cost)} R</p>
            <p>Decision window {stamp(row.base.start)} to {stamp(row.base.last)}. Intervals are 95% calendar-block estimates. Net includes comparable funding and excludes ambiguous exits.</p>
            <p>10 / 25 / 50 / 75 / 90 percentiles in ATR · MAE {row.base.mae.map(fmt).join(" / ")} · MFE {row.base.mfe.map(fmt).join(" / ")}</p>
            <p>Signed funding {fmt(row.base.carry)} R · Double friction {fmt(row.base.stress)} R · Trial {row.base.trial}</p>
          </details>
        </> : <p>Historical estimates unavailable</p>}
        {row.reasons.length>0 && <p>Rejected · {row.reasons.join(" · ")}</p>}
        <button type="button" className="mini-btn" aria-pressed={preview===row.id} onClick={()=>toggle(row)}>
          {preview===row.id?"Hide preview":"Preview levels"}</button>
      </section>)}
    </details>
    <details><summary>Model status</summary>
      <p>EWMA · {p.sigma?"baseline available":"unavailable"} · No learned challenger is enabled.</p>
      {p.models.map(m=><p key={m.model}><strong>{m.model} · {m.status}</strong> {m.reason}</p>)}
    </details>
    <details><summary>Evidence and costs</summary>
      <p>{p.source} · {p.symbol} · {p.n} bars from {stamp(p.start)} through {stamp(p.asOf)} (open times). Observed {stamp(p.observed)}.</p>
      <p>Per side · 10 bp fee + 2 bp slippage. Cost share uses TP1 before funding. Volume nodes use bar volume at typical price.</p>
      <p>Input {p.hash} · Engine {p.fingerprint} · Report {p.report??"unavailable"}</p>
    </details>
  </section>;
}
