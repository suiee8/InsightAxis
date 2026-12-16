import { buildPlans, checks, classify, defaults, messages, type Policy, type Market, type Development } from "@/lib/plan-quality";
import { createHash } from "node:crypto";
import { analyze, captureAnalysis, engineFingerprint, entryGrid, MIN_BARS, type OverlayItem } from "@insightaxis/agent";
import type { Bar } from "@insightaxis/indicators";
import { activeMarket } from "@/lib/markets";
import { positionItems, rank, type Candidate, type ModelStatus, type PaperPlan, type PlanScore } from "@/lib/perp-plan";
import { AnalysisError, internalApi } from "./analysis";
import { internalFetch, authHeaders } from "./token";
import { defaultPrecision, timeframeMs, toBars, type AnalyzeRequest, type CandlesPayload, type Timeframe } from "./analysis-input";

type Frame = {
  market?:Market; development?:Development;
  symbol:string; timeframe:string; observed:number; context:PaperPlan["context"]; models:ModelStatus[];
  replays?:PaperPlan["replays"];
  barriers?:import("@/lib/perp-plan").Barrier[];
  series:Partial<Record<Timeframe,CandlesPayload>>; report:string|null; offHours:boolean|null; calendar:string;
};
type Forecast = { sigma:number; mae75?:number; mfe50?:number; scores:Record<string,PlanScore> };
const hash = (x:unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const quant = "/api/v1/learning/quant/";

export function evaluateCandidate(input:Pick<Candidate,"id"|"side"|"kind"|"entry"|"stop"|"targets">, atr:number, sigma:number|null, score:PlanScore|null): Candidate {
  const {entry,stop,side,targets} = input;
  const sign = side==="long"?1:-1;
  const risk = (entry-stop)*sign;
  const rr = targets.map(t => sign*(t-entry)/risk);
  const costShare = .0012*(entry+targets[0]!)/Math.abs(targets[0]!-entry);
  const reasons:string[]=[];
  if (!(Number.isFinite(atr) && atr>0 && Number.isFinite(entry) && entry>0 && risk>0 && stop>0 && targets.every(t=>t>0) && targets.length===3 && rr.every((v,i)=>Number.isFinite(v) && v>(rr[i-1]??0)))) reasons.push("Invalid level order");
  if (risk<.5*atr || risk>5*atr) reasons.push("Outside ATR limits");
  if (rr[0]!<1) reasons.push("TP1 below 1R");
  if (!(costShare<=.25)) reasons.push("Costs above 25%");
  if (!sigma || !Number.isFinite(sigma) || sigma<0) reasons.push("Forecast unavailable");
  else if (risk<entry*sigma) reasons.push("Stop inside forecast distance");
  if (!score || !Number.isSafeInteger(score.n) || score.n<30 || !Number.isFinite(score.expected) || !(score.interval[0]>=0 && score.interval[0]<=score.interval[1] && score.interval[1]<=1)
      || !(score.bound[0]<=score.expected && score.expected<=score.bound[1]) || !score.bound.every(Number.isFinite)) {
    reasons.push("Calibrated evidence unavailable");
    score = null;
  } else {
    if (!(score.probability>=.55 && score.probability<=1)) reasons.push("Probability below 55%");
    if (!(score.bound[0]>0)) reasons.push("Lower bound at or below zero");
  }
  return {...input,rr,costShare,score,reasons};
}

export function layers(bars:Bar[], span:number, context:PaperPlan["context"], forecast:Forecast|null, regime:string) {
  const {swings,dominant,entries,at,atr} = entryGrid(bars);
  const last = bars.at(-1)!;
  const asOf = last.t;
  if (!(atr>0)) throw new AnalysisError("No measurable range in this window.",422);
  const tick = context.tick && context.tick>0 && Number.isFinite(context.tick) ? context.tick : 10**-defaultPrecision(last.c);
  const round = (n:number) => Number((Math.round(n/tick)*tick).toPrecision(12));
  const items:OverlayItem[]=[];
  const facts = [hash(bars)];
  const levels:number[]=[];
  function line(group:OverlayItem["group"],tone:OverlayItem["tone"],label:string,price:number,from=asOf) {
    if (!(price>0)) return;
    items.push({id:group+"."+items.length,group,kind:"line",tone,label,price:round(price),from,facts});
  }
  const clusters:{price:number; touches:number}[]=[];
  for (const swing of swings) {
    const found=clusters.find(x=>Math.abs(x.price-swing.price)<=.25*atr);
    if (found) {found.price=(found.price*found.touches+swing.price)/(found.touches+1); found.touches++;}
    else clusters.push({price:swing.price,touches:1});
  }
  clusters.sort((a,b)=>b.touches-a.touches || Math.abs(a.price-last.c)-Math.abs(b.price-last.c));
  for (const c of clusters.slice(0,6)) {
    levels.push(round(c.price));
    const resistance=c.price>last.c;
    line("clusters",resistance?"resistance":"support",`${resistance?"Resistance":"Support"} · ${c.touches} touches`,c.price);
  }
  for (const high of [true,false]) {
    const c=clusters.find(x=>(x.price>last.c)===high);
    if(c) items.push({id:"supply."+high,kind:"zone",group:"supply",low:round(c.price-.2*atr),high:round(c.price+.2*atr),
      label:high?"Supply":"Demand",tone:high?"resistance":"support",from:asOf,facts});
  }
  const recent=bars.slice(-100);
  const hi=Math.max(...recent.map(b=>b.h)), lo=Math.min(...recent.map(b=>b.l));
  const width=(hi-lo)/24;
  if(width>0) {
    const bins=Array.from({length:24},(_,i)=>({price:lo+(i+.5)*width,volume:0}));
    for (const b of recent) bins[Math.max(0,Math.min(23,Math.floor(((b.h+b.l+b.c)/3-lo)/width)))]!.volume+=b.v;
    for(const b of bins.sort((a,b)=>b.volume-a.volume).slice(0,3)) if(b.volume>0) {
      levels.push(round(b.price));
      line("profile","zone","Volume node · bar proxy",b.price);
    }
  }
  if(dominant) {
    const from=dominant.end.confirmedT+span;
    for(const q of [.236,.382,.5,.618,.786,-.272,-.618]) {
      const price=at(q);
      if(price>0) levels.push(round(price));
      line("fibonacci","pattern","Fib "+(q<0?1-q:q).toFixed(3),price,from);
    }
  }
  const n=recent.length;
  const mean=recent.reduce((s,b)=>s+b.c,0)/n;
  const slope=recent.reduce((s,b,i)=>s+(i-(n-1)/2)*(b.c-mean),0)*12/(n*(n*n-1));
  const center=(i:number)=>mean+(i-(n-1)/2)*slope;
  const trend=Math.abs(slope*n)<atr?"flat":slope>0?"rising":"falling";
  for(const direction of [-1,1]) {
    const edge=direction*Math.max(...recent.map((b,i)=>direction*((direction===1?b.h:b.l)-center(i))));
    items.push({id:"channel."+direction,kind:"path",group:"channel",tone:"wave",label:"Trend channel",facts,
      points:[0,n-1].map(i=>({t:recent[i]!.t,price:center(i)+edge,label:""}))});
  }
  line("state","wave",regime+" · "+trend,last.c);

  const rows=new Map<string,Candidate>();
  for(const spec of entries) {
    const {side,kind}=spec;
    const sign=side==="long"?1:-1;
    const entry=round(spec.entry);
    if(kind==="limit" && sign*(last.c-entry)<=0) continue;
    const ordered=[...new Set(levels)].sort((a,b)=>sign*(a-b));
    const protective=ordered.filter(x=>sign*(x-entry)<0).at(-1);
    const stops=protective?[protective-sign*.25*atr]:[];
    if(forecast) {
      const minimum=Math.max(.5*atr,entry*forecast.sigma);
      const rawStop=(entry-sign*minimum)/tick;
      stops.push((sign===1?Math.floor(rawStop):Math.ceil(rawStop))*tick);
      if(forecast.mae75) stops.push(entry-sign*forecast.mae75*atr);
    }
    const options=ordered.filter(x=>sign*(x-entry)>0);
    const starts=[0];
    if(forecast?.mfe50) starts.push(options.findIndex(x=>Math.abs(x-entry)>=forecast.mfe50!*atr));
    for(const start of starts) for(const stop of stops.map(round)) {
      const targets=options.slice(start,start+3);
      if(start<0 || targets.length<3 || stop<=0 || sign*(entry-stop)<=0) continue;
      const id=hash([side,kind,entry,stop,targets]);
      rows.set(id,evaluateCandidate({id,side,kind,entry,stop,targets},atr,forecast?.sigma??null,forecast?.scores[id]??null));
    }
  }
  const candidates=rank([...rows.values()]);
  const chosen=candidates.find(row=>!row.reasons.length)??null;
  if(chosen) items.push(...positionItems(chosen,asOf));
  return {atr,levels:[...new Set(levels)],trend,candidates,chosen,overlay:items};
}

export function ewma(bars:Bar[], span:number, close:number) {
  const day=86400000, step=300000;
  const end=Math.floor(close/day)*day;
  const start=end-3*day-step;
  const window=bars.filter(b=>b.t>=start && b.t<end);
  if(window.length!==865 || window.some((b,i)=>b.t!==start+i*step || b.closed===false || !(b.c>0 && Number.isFinite(b.c))))
    return {days:0,sigma:null};
  let variance=0;
  for(let i=1;i<865;i+=288) {
    let rv=0;
    for(let j=i;j<i+288;j++) rv+=Math.log(window[j]!.c/window[j-1]!.c)**2;
    variance=i===1 ? rv : .94*variance+.06*rv;
  }
  return {days:3,sigma:variance>0 && Number.isFinite(variance) ? Math.sqrt(variance*48*span/day):null};
}

export function barrierLadder(price:number,atr:number,sigma:number|null,samples:Frame["barriers"],tf:string) {
  const rows:Candidate[]=[];
  for(const side of ["long","short"] as const) for(const multiple of (["5m","15m"].includes(tf)?[1,2]:[2])) {
    const sign=side==="long"?1:-1;
    const targets=[multiple,multiple+1,multiple+2].map(r=>price+sign*r*atr);
    if(Math.min(...targets,price-atr)<=0)continue;
    const riskCost=.0012*(price+targets[0]!)/atr;
    const base=samples?.find(s=>s.side===side && s.multiple===multiple);
    const id=hash(["M-A1",tf,side,price,atr,multiple,base?.trial]);
    const row=evaluateCandidate({side,entry:price,stop:price-sign*atr,targets,kind:"market",id},atr,sigma,null);
    // The verified M-A1 report contains unconditional descriptive rates only.
    // Never substitute them for a calibrated score or a qualified replay.
    if(!base) row.reasons.push("Verified barrier history unavailable");
    else if(!base.bound)row.reasons.push("Insufficient comparable outcomes");
    else if(base.bound[0]<=0)row.reasons.push("Lower bound at or below zero");
    if(base && base.probability<.55)row.reasons.push("Base rate below 55%");
    if(base?.reason.startsWith("incomplete blocks")) row.reasons.push("Incomplete historical blocks");
    if(base && (base.comparableByFold?.length!==3 || base.comparableByFold.some(n=>n<30)))
      row.reasons.push("Insufficient comparable outcomes across folds");
    row.reasons.push("No qualified paired replay");
    rows.push({...row,base,multiple,breakeven:(1+riskCost)/(1+multiple)});
  }
  return rows.sort((a,b)=>(b.base?.bound?.[0]??-Infinity)-(a.base?.bound?.[0]??-Infinity)
    || a.costShare-b.costShare || a.id.localeCompare(b.id));
}

export function summarizeLadder(rows:Candidate[]) {
  const preview=rows[0]??null;
  const chosen=rank(rows).find(row=>row.score && !row.reasons.length)??null;
  const verdict=chosen ? chosen.side : "No trade";
  const reasons:string[]=[];
  const supported=rows.filter(row=>row.base?.bound);
  if(!chosen) {
    if(rows.length && rows.every(row=>row.reasons.includes("Stop inside forecast distance")))
      reasons.push("Every fixed one-ATR preview falls inside the required volatility distance.");
    if(!rows.some(row=>row.base)) reasons.push("Verified barrier history unavailable.");
    else if(!supported.length) reasons.push("No setup has enough comparable days for a net return interval.");
    else if(supported.every(row=>row.base!.bound![0]<=0))
      reasons.push("No trade (expected value after costs is not positive)");
    if(rows.length && rows.every(row=>row.base && row.base.probability<.55))
      reasons.push("Every historical hit rate is below 55%.");
    if(rows.length && rows.every(row=>!row.score))
      reasons.push("No calibrated score is available. Historical previews are discretionary only.");
    if(rows.some(row=>row.reasons.includes("No qualified paired replay")))
      reasons.push("No qualified paired replay.");
  }
  return {preview,chosen,verdict,reasons};
}

export async function analyzePerp(req:AnalyzeRequest, clock:()=>number=Date.now, config:Policy=defaults): Promise<PaperPlan> {
  const instrument=activeMarket(req.venue,req.symbol);
  if(!instrument || instrument.marketType!=="perp") throw new AnalysisError("Perpetual required.",422);
  const query=new URLSearchParams({symbol:req.symbol,timeframe:req.timeframe});
  const res=await internalFetch(fetch, internalApi()+quant+"frame?"+query,{headers:authHeaders(),cache:"no-store",signal:AbortSignal.timeout(6500)}).catch(()=>null);
  if(!res?.ok) throw new AnalysisError("The verified candle cache is unavailable. Retry after the background refresh.",503);
  const frame=await res.json() as Frame;
  const now=clock();
  if(frame.symbol!==req.symbol || frame.timeframe!==req.timeframe || frame.observed>now+1000 || now-frame.observed>3000)
    throw new AnalysisError("The cached frame does not match this request.",503);
  function check(tf:Timeframe) {
    const p=frame.series[tf];
    if(!p) return [];
    const bars=toBars(p,true).bars;
    const step=timeframeMs(tf);
    if(bars.some((b,i)=>b.t<Date.UTC(2026,10,1)||b.t%step||b.t+step>now||(i>0&&b.t!==bars[i-1]!.t+step)))
      throw new AnalysisError("Candle sequence unavailable.",503);
    return bars;
  }
  const five=check("5m");
  // The extra five-minute closes are for EWMA only. Preserve the engine input window.
  const bars=req.timeframe==="5m"?five.slice(-1000):check(req.timeframe);
  const last=bars.at(-1), span=timeframeMs(req.timeframe);
  if(!last || bars.length<21 || now-last.t>2*span+15000) throw new AnalysisError("Not enough current candles.",503);
  const mtf=(Object.keys(frame.series) as Timeframe[]).filter(tf=>tf!==req.timeframe)
    .map(timeframe=>({timeframe,bars:(timeframe==="5m"?five.slice(-1000):check(timeframe)).filter(b=>b.t+timeframeMs(timeframe)<=last.t+span)}));
  const ctx=frame.context;
  let regime="unavailable";
  const verdict=bars.length>=MIN_BARS?await analyze({instrument:{venue:req.venue,symbol:req.symbol,assetClass:instrument.assetClass,
    marketType:"perp",precision:ctx.tick?Math.max(0,Math.ceil(-Math.log10(ctx.tick))):defaultPrecision(last.c),transport:"relay",delayed:false},
    timeframe:req.timeframe,tfMs:span,mtf,bars,now:frame.observed,lastPrice:last.c,llm:null,
    fetchers:{derivatives:async()=>({funding_rate:ctx.funding_rate??null,open_interest:ctx.open_interest??null,next_funding_time:ctx.next_funding_time??null})}
  }, (packet,prepared)=>{
    regime=captureAnalysis(packet,prepared.atr,{timeframe:req.timeframe,bars},prepared.ctx.mtf??[],true).regime??"unavailable";
  }):null;
  const closed=last.t+span;
  const {sigma,days}=ewma(five,span,closed);
  const layer=layers(bars,span,ctx,sigma ? {sigma,scores:{}} : null,regime);
  const rows=barrierLadder(last.c,layer.atr,sigma,frame.barriers,req.timeframe);
  const geometry={
    strictReasons:rows.map(row=>row.reasons),
    tested:layer.candidates.length,
    feasible:layer.candidates.filter(c=>c.reasons.every(r=>r==="Calibrated evidence unavailable")).length,
    volatilityFloorATR:sigma ? last.c*sigma/layer.atr : null,
  };
  const decision=summarizeLadder(rows);
  const {chosen}=decision;
  const market=frame.market??{};
  const development=frame.development?.scope===req.symbol.split("/")[0]+"USDT/"+req.timeframe && frame.development.periodEnd<=closed ? frame.development : undefined;
  const higher=mtf.filter(h=>timeframeMs(h.timeframe)>span && h.bars.length>=2).sort((a,b)=>timeframeMs(a.timeframe)-timeframeMs(b.timeframe))[0]?.bars;
  const alignment=higher?Math.sign(higher.at(-1)!.c-higher.at(-2)!.c):0;
  const {plans,ref}=buildPlans(bars,layer.atr,config,market,development,alignment,hash);
  const {best,tier,codes}=classify(chosen,plans,checks(req.symbol,req.timeframe,now,closed,span,market,frame.offHours,config));
  const preview=best;
  layer.candidates=plans;
  layer.chosen=chosen;
  if(sigma) for(const sign of [-1,1]){
    const price=last.c*(1+sign*sigma);
    if(price>0)layer.overlay.push({id:"ewma."+sign,group:"forecast",kind:"line",tone:"wave",price,
      label:"EWMA · 48 bars",from:last.t,facts:[hash(frame.series["5m"])]});
  }
  if(best) layer.overlay.push(...positionItems(best,last.t,!chosen));
  const recent=bars.slice(-20);
  const vol=recent.reduce((s,b)=>s+b.v,0);
  const taker=vol>0&&recent.every(b=>b.bv!=null)?2*recent.reduce((s,b)=>s+b.bv!,0)/vol-1:null;
  const inputHash=hash(["phase27",tier,market,config,development,ref,frame.replays,geometry,frame.series,frame.context,frame.calendar,frame.offHours,frame.report,engineFingerprint(),layer.candidates]);
  const id=hash([req.symbol,req.timeframe,last.t,inputHash]);
  const plan:PaperPlan={...layer,best,tier,codes,policy:config,reference:ref,market,development,id,saved:false,symbol:req.symbol,timeframe:req.timeframe,asOf:last.t,observed:frame.observed,
    verdict:tier,regime,context:{...ctx,taker},offHours:frame.offHours,calendar:frame.calendar,preview,ewmaDays:days,
    source:"Binance USD-M · closed candles",hash:inputHash,fingerprint:engineFingerprint(),n:bars.length,start:bars[0]!.t,
    models:frame.models,replays:frame.replays,geometry,report:frame.report,sigma,summary:verdict?.summary??null,
    reasons:[...codes.map(k=>messages[k]),
      ...(!frame.replays?.length ? ["Verified replay support unavailable."] : []),
      ...(!chosen?["No qualified paired replay. Calibrated evidence unavailable."]:[]),

      ...(!verdict?["The engine needs more closed bars for Elliott Wave and indicator context."]:[])],
    overlay:[...layer.overlay,...(verdict?.overlay??[]).filter(x=>["ew","patterns"].includes(x.group))]};
  const receipt=await internalFetch(fetch, internalApi()+quant+"snapshot",{method:"POST",headers:{...authHeaders(),"content-type":"application/json"},
    body:JSON.stringify({id,symbol:plan.symbol,timeframe:plan.timeframe,captured:frame.observed,body:plan}),signal:AbortSignal.timeout(1400)}).catch(()=>null);
  plan.saved=!!receipt?.ok;
  return plan;
}
