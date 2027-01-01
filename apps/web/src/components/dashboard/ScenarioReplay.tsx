"use client";

import { useEffect, useState } from "react";
import GradientText from "../react-bits/GradientText";
import styles from "./ScenarioReplay.module.css";

type Bar = [time:number, open:number, high:number, low:number, close:number, segment:number, legTime:number|null, legPrice:number|null, atr:number|null, oi:boolean];
type Pivot = [extreme:number, confirmed:number, price:number, segment:number];
type Call = [time:number, setup:number, trigger:number, stop:number|null, exit:number, net:number|null, side:number];
export type History = { market:string; width:number; bars:Bar[]; points:Pivot[]; events:Call[] };
const names = ["Wave 3 start","Wave 5 exhaustion","Sweep and reclaim","Breakout and retest","Trend pullback","Unwind"];
const utc = (t:number) => new Date(t * 60000).toISOString().slice(0,16).replace("T"," ");
const price = (n:number|null) => n == null ? "—" : n.toLocaleString("en-US",{maximumFractionDigits:4});

export function asOf(data:History, bar:Bar) {
  const t = bar[0];
  const points = data.points.filter(p => p[1] <= t && p[3] === bar[5]);
  const rows = names.map((name,k) => {
    const past = data.events.filter(e => e[1] === k && e[0] <= t);
    const last = past.at(-1);
    const settled = past.filter(e => e[4] <= t && e[5] != null);
    const n = settled.length;
    return {name, count:past.length, n, time:last?.[0], trigger:last?.[2] ?? null,
      side:last?.[6], stop:last && last[0]+60 <= t ? last[3] : null,
      win:n ? (100*settled.filter(e=>e[5]!>0).length/n).toFixed(1)+"%" : "—",
      net:n ? (settled.reduce((v,e)=>v+e[5]!,0)/n).toFixed(2) : "—"};
  });
  return {rows,points};
}

function Waves({bars, points, width}:{bars:Bar[];points:Pivot[];width:number}) {
  const last = bars.at(-1)!;
  const start = bars[0]![0];
  const hi = Math.max(...bars.map(b=>b[2]));
  const lo = Math.min(...bars.map(b=>b[3]));
  const x = (t:number)=>8+(t-start)*798/Math.max(width*2,last[0]-start);
  const y = (p:number)=>12+(hi-p)*196/(hi-lo||1);
  const step = Math.min(9,520/Math.max(2,bars.length));
  const end = points.at(-1);
  const legT = last[6] ?? last[0], legP = last[7] ?? last[4];
  return <svg viewBox="0 0 915 224" role="img" aria-label="Historical candles with solid confirmed swings and a dashed provisional leg">
    {[hi,(hi+lo)/2,lo].map((v,i)=><g key={i}>
      <path d={`M0 ${y(v)}H814`} stroke="var(--line)"/>
      <text x={822} y={y(v)+5} fill="currentColor" fontSize={14}>{price(v)}</text>
    </g>)}
    {bars.map(([t,o,h,l,c])=><g key={t} stroke={c>=o?"var(--up)":"var(--down)"} opacity=".78">
      <title>{utc(t)} UTC · O {price(o)} H {price(h)} L {price(l)} C {price(c)}</title>
      <path d={`M${x(t)} ${y(l)}V${y(h)}`}/>
      <path strokeWidth={step} d={`M${x(t)} ${y(o)}v${y(c)-y(o)||1}`}/>
    </g>)}
    <svg width="815" height="224" overflow="hidden">
      <polyline points={points.map(p=>x(p[0])+","+y(p[2])).join(" ")} fill="none" stroke="currentColor" strokeWidth={2}/>
      {end && <line x1={x(end[0])} y1={y(end[2])} x2={x(legT)} y2={y(legP)} stroke="currentColor" strokeWidth={2} strokeDasharray="6 5"/>}
      {points.filter(p=>p[0]>=start).map(p=><circle key={p[1]} cx={x(p[0])} cy={y(p[2])} r={4} fill="currentColor">
        <title>{price(p[2])} · extreme {utc(p[0])} · confirmed {utc(p[1])} UTC</title>
      </circle>)}
    </svg>
  </svg>;
}

export function ReplayView({data}:{data:History}) {
  const {bars,events,width}=data;
  const latest=bars.length-1;
  const [index,setIndex]=useState(latest);
  const bar=bars[index]!;
  const t=bar[0];
  const {points,rows}=asOf(data,bar);
  const view=bars.slice(Math.max(0,index-75),index+1).filter(b=>b[5]===bar[5]);
  const prev=events.findLast(e=>e[0]<t);
  const next=events.find(e=>e[0]>t);
  const jump=(time:number)=>{const i=bars.findIndex(b=>b[0]===time); if(i>=0)setIndex(i);};
  const now=rows.filter(r=>r.time===t);
  const status=t<26428320 || t+60+(width===240?1440:7200)>29977920 ? "Outside scoring window" :
    !bar[8] ? "ATR warming up" : now.length ? now.map(r=>r.name).join(" · ") : "No setup";
  return <>
    <div className={styles.line}><strong aria-live="polite">{status}</strong><span>Bar close {utc(t)} UTC · {price(bar[4])} USDT</span></div>
    <Waves bars={view} points={points} width={width}/>
    <div className={styles.line}><small>{utc(view[0]![0])} UTC</small><small>━━ Confirmed at 2 × ATR(14)　┄┄ Provisional</small></div>
    <input aria-label="Replay bar" type="range" min={0} max={latest} value={index} onChange={e=>setIndex(Number(e.target.value))}/>
    <div className={styles.actions}>
      <button disabled={!prev} onClick={()=>prev&&jump(prev[0])}>Previous setup</button>
      <button disabled={!index} onClick={()=>setIndex(index-1)}>−1 bar</button>
      <button disabled={index===latest} onClick={()=>setIndex(index+1)}>+1 bar</button>
      <button disabled={!next} onClick={()=>next&&jump(next[0])}>Next setup</button>
      <button disabled={index===latest} onClick={()=>setIndex(latest)}>Latest</button>
    </div>
    <p>Last accepted trigger and invalidation in USDT. Entry follows by 60 minutes. The stop is one ATR from entry. Results include only closed events, after 12 bp costs and funding.</p>
    <div className={styles.scroll}>
      <table><thead><tr>{["Scenario","Last trigger · UTC","Trigger","Invalidation","Events","Closed","Win rate","Net bp / trade"].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(r=><tr key={r.name} data-active={r.time===t}>
        <td><strong>{r.name}</strong><small>Not validated</small></td>
        <td>{r.time ? <button onClick={()=>jump(r.time!)}>{utc(r.time)}</button> : "—"}{r.time && <small>{r.side===1?"Upward":"Downward"} scenario</small>}</td>
        <td>{price(r.trigger)}</td><td>{r.time===t?"Pending entry":price(r.stop)}</td>
        <td>{r.count}</td><td>{r.n}</td><td>{r.win}</td><td>{r.net}</td>
      </tr>)}</tbody></table>
    </div>
    <small>{!bar[9] && "Open interest unavailable at this close. "}The archive ends Dec 30, 2026 at 23:59 UTC. Scoring excludes bars without the full holding window. Gaps reset structure.</small>
  </>;
}

function Archive({market,width}:{market:string;width:number}) {
  const [history,setHistory]=useState<History|null>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/replay/${market}-${width}.json`,{signal:controller.signal}).then(async response=>{
      if(!response.ok) throw Error();
      const d:History=await response.json();
      if(d.market!==market||d.width!==width||!d.bars.length||d.bars.at(-1)![0]>29977920) throw Error();
      setHistory(d);
    }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[market,width]);
  if(error)return <p role="alert">Historical archive unavailable.</p>;
  return history?<ReplayView data={history}/>:<p role="status">Loading historical bars…</p>;
}

export function ScenarioReplay({symbol}:{symbol:string}) {
  const [width,setWidth]=useState(240);
  const base=symbol.split("/")[0]!;
  if(!["BTC","ETH","XAU","XAG"].includes(base))return <p>No setup history for this market. Replay is available for BTC, ETH, gold and silver.</p>;
  const market=base+"USDT";
  return <section className={"panel "+styles.replay}>
    <div className={styles.line}><h2><GradientText followPointer>Wave &amp; setup history</GradientText></h2>
      <div className={styles.actions}>{[240,1440].map(w=><button key={w} aria-pressed={w===width} onClick={()=>setWidth(w)}>{w===240?"4h · 1 day max":"Daily · 5 days max"}</button>)}</div>
    </div>
    <p>Binance {market} perpetual · Historical replay only · Wave counts and pivots are descriptive, not a tested signal. {base.startsWith("X")?"Under two years of history. Descriptive only.":"BTC and ETH pooled for testing. No setup passed all five checks."}</p>
    <Archive key={market+width} market={market} width={width}/>
  </section>;
}
