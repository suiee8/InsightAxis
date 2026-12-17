"use client";

import { useEffect, useState } from "react";
import { positionItems, sizeFor, type Candidate, type PaperPlan } from "@/lib/perp-plan";
import { TierCounts } from "@/components/learning/TierCounts";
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
  const active=p.best;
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
    <div className="tier-labels"><strong>Unvalidated</strong><strong data-tier={p.tier}>{p.tier}</strong></div>
    <p>Paper only · {p.timeframe} · {stamp(p.asOf)} candle</p>
    {p.codes.length>0 && <p>{p.codes.join(" · ")}</p>}
    <p>{p.reasons.filter(reason=>!reason.startsWith("No qualified")).join(" ")}</p>
    {p.best && <section className="vd-ov">
      <h3>{p.best.side.toUpperCase()} · {p.best.kind} reference {fmt(p.best.entry)}</h3>
      <p>Stop {fmt(p.best.stop)} · {p.best.structural?"20-bar structural level":"reference range"}<br/>
      {p.best.targets.map((t,i)=><span key={i}>TP{i+1} {fmt(t)} · {p.best!.rr[i]}R<br/></span>)}</p>
      <Numbers row={p.best}/>
    </section>}
    <details open><summary>Why no evidence of an edge</summary>
      <p>No qualified paired replay. A plan needs a fresh closed bar, current quote and listing, verified open session and sufficient depth. The development estimate is not a calibrated classifier. The strict policy still needs independent fills, complete blocks, positive cost-adjusted evidence and owner approval.</p>
      <p>Pending forward evidence is collected separately. A prior or a discretionary outcome cannot qualify a plan.</p>
      <p>Price checks use {p.reference.method} {fmt(p.reference.value)} · risk {p.policy.minAtr}–{p.policy.maxAtr} reference ATR or a protective structural level above the minimum · TP1 ≥ {p.policy.minRR}R · costs ≤ {p.policy.maxCost}% of risk.</p>
      <p>Binance USD-M · {p.market.status??"status unavailable"} · spread {fmt(p.market.spread)} bp · two-sided depth {fmt(p.market.depth)} USDT. Limits {p.policy.maxSpread} bp and {p.policy.minDepth} USDT.
      {p.market.quoteAt && " One quote at "+stamp(p.market.quoteAt)+"."}</p>
    </details>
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
      <p>Estimated size {fmt(sizeFor(selected,+risk.account,+risk.pct,ctx))} contracts. Funding and gaps can exceed planned risk.</p>
      <label>Account USDT <input type="number" min="0" value={risk.account} onChange={e=>setRisk({...risk,account:e.target.value})}/></label>
      <label>Risk % <input type="number" min="0" max="1" step=".05" value={risk.pct} onChange={e=>setRisk({...risk,pct:e.target.value})}/></label>
    </>}
    {active && <section className="vd-ov">
      <strong>MANUAL · discretionary, not an engine verdict</strong>
      <p>Paper only. Fill at the next open after your click. Keep the displayed levels fixed. Invalid opening gaps cancel the fill. Exit at TP1, stop or 48 bars. Results are in R.</p>
      <button className="vd-run" type="button" disabled={!p.saved || message==="Saving…" || message==="Manual paper trade logged"} onClick={()=>void paper()}>Paper-trade this plan</button>
      <p role="status">{p.saved?message:"Tracking unavailable"}</p>
    </section>}
    <TierCounts revision={message}/>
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
    {!p.best && <button type="button" className="mini-btn" disabled={!p.saved || logged==="Logged" || logged==="Saving…"} onClick={()=>void track()}>
      {logged || (p.saved ? "Log "+p.verdict.toLowerCase()+" to paper journal" : "Tracking unavailable")}
    </button>}
    <details><summary>Paper journal</summary>
      {journal?.map(r=><p key={r.id}>{stamp(r.tracked)} · {r.symbol} {r.timeframe} · {r.decision}</p>)??"Unavailable"}
      {journal?.length===0 && "No entries yet."}
    </details>
    <details open><summary>Plan ladder · {p.candidates.length}</summary>
      {p.candidates.map(row=><section className="vd-ov" key={row.id}>
        <strong>{row.side} · {row.kind} {fmt(row.entry)}</strong> · Stop {fmt(row.stop)}
        <p>{row.targets.map((t,i)=>"TP"+(i+1)+" "+fmt(t)+" ("+row.rr[i]!.toFixed(2)+"R)").join(" · ")}</p>
        <Numbers row={row}/>
        {row.reasons.length>0 && <p>Rejected · {row.reasons.join(" · ")}</p>}
        {p.best?.id===row.id && <button type="button" className="mini-btn" aria-pressed={preview===row.id} onClick={()=>toggle(row)}>
          {preview===row.id?"Hide levels":"Show levels"}</button>}
      </section>)}
    </details>
    <details><summary>Model status</summary>
      <p>EWMA · {p.sigma?"baseline available":"unavailable"} · No learned challenger is enabled.</p>
      {p.models.map(m=><p key={m.model}><strong>{m.model} · {m.status}</strong> {m.reason}</p>)}
    </details>
    <details><summary>Evidence and costs</summary>
      <p>{p.source} · {p.symbol} · {p.n} bars from {stamp(p.start)} through {stamp(p.asOf)} (open times). Observed {stamp(p.observed)}.</p>
      <p>Per side · 10 bp fee + 2 bp slippage. Cost share uses round-trip costs at the stop divided by initial risk. Volume nodes use bar volume at typical price.</p>
      {p.development && <p>Development only · Historical counts use default geometry even when you change settings · {p.development.source} · {stamp(p.development.start)} to {stamp(p.development.periodEnd)} exclusive · 2R, 48 bars · {p.development.weight} prior observations · {p.development.hash} · {p.development.fingerprint}</p>}
      <p>Input {p.hash} · Engine {p.fingerprint} · Report {p.report??"unavailable"}</p>
    </details>
  </section>;
}


function Numbers({row}:{row:Candidate}){
  const e=row.estimate;
  return <>
    <p>Cost share {percent(row.costShare)} · breakeven p* {percent(row.breakeven)} {e?.carry==null?"excluding funding":"including estimated funding"}</p>
    {e?<><p>Target before stop {percent(e.p)} · 95% credible interval {e.interval.map(percent).join(" – ")} · n={e.n} · {percent(e.priorShare)} prior.</p>
      <p>Estimated net {fmt(e.net)}R · 95% interval {e.bound.map(fmt).join(" to ")}R · funding {e.carry==null?"unknown, excluded":fmt(e.carry)+"R"} (n={e.fundingN}).</p>
      {e.bound[0]<=0 && <strong>plan has no demonstrated positive expectancy</strong>}
      <p>{e.first && e.last?stamp(e.first)+" to "+stamp(e.last):"Prior only. Waiting for comparable barriers."} · conditional on either barrier resolving. Rank margin {percent(e.edge)} · {row.aligned?"higher timeframe aligned":"no confirmed alignment"}.</p>
    </>:<p>Estimate unavailable.</p>}
  </>;
}
