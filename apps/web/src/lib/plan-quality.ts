import type { Bar } from "./market/types";
import type { Candidate } from "./perp-plan";
import { barrierPayoff, SIMULATED_SIDE_COST } from "./reference-tools";

export const discretionary="Plan available (unvalidated, discretionary)";
export type Tier="Evidence-qualified"|typeof discretionary|"No trade";
export const defaults={maxCost:15,minAtr:.75,maxAtr:3,minRR:1.5,maxSpread:10,minDepth:1000};
export type Policy=typeof defaults;
export const labels:Record<keyof Policy,string>={maxCost:"Max cost (% of risk)",minAtr:"Min ATR",maxAtr:"Max ATR",minRR:"Min TP1 R",maxSpread:"Max spread (bp)",minDepth:"Min depth per side (USDT)"};
export function policy(raw:unknown):Policy {
  const result={...defaults};
  if(raw==null)return result;
  if(typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid plan settings");
  for(const [key,v] of Object.entries(raw)){
    if(!Object.hasOwn(defaults,key)||typeof v!=="number"||!Number.isFinite(v)||v<=0)throw Error("Invalid plan setting");
    result[key as keyof Policy]=v;
  }
  if(result.minAtr>result.maxAtr)throw Error("Minimum ATR exceeds maximum");
  return result;
}

type Cell={p:number;interval:[number,number];n:number;hits:number;fundingN:number;carry:number|null;priorShare:number;first:number|null;last:number|null;folds:number[]};
export type Development={scope:string;hash:string;source:string;start:number;periodEnd:number;fingerprint:string;weight:number;multiple:number;sides:Record<"long"|"short",Cell>};
export type Market={status?:string;quoteAt?:number;listingAt?:number;observed?:number;spread?:number;depth?:number;tick?:number;bid?:number;ask?:number};
export type Estimate=Cell & {net:number;bound:[number,number];cost:number;breakeven:number;edge:number};
export const messages={
  COST_DOMINATED:"cost-dominated, informational only",
  TIMEFRAME:"Plans are available on 1h, 4h and 1d. Other intervals are context only.",
  STALE:"A fresh closed candle and current market snapshot are required.",
  CLOSED:"The venue, market or underlying is closed or in maintenance.",
  UNKNOWN_MARKET:"Trading status could not be verified.",
  LIQUIDITY:"The spread or available depth fails the liquidity settings.",
  RISK:"No valid stop within the reference range or at a qualifying structural level.",
  COST:"Round-trip cost exceeds the configured share of stop distance.",
  REWARD:"TP1 misses the minimum reward-to-risk ratio.",
  LEVELS:"Ordered, positive tick-aligned levels are unavailable.",
  DEVELOPMENT:"A verified descriptive cell for this geometry is unavailable.",
};
export type Code=keyof typeof messages;
export function estimate(c:Cell,r:number,cost:number,targetCost=cost):Estimate {
  const carry=c.carry??0;
  // The descriptive grid may only have mean cost. An actual plan has two distinct exits.
  const win=r-targetCost;
  const loss=1+cost;
  const net=(p:number)=>p*win-(1-p)*loss+carry;
  const breakeven=(loss-carry)/(loss+win);
  return {...c,net:net(c.p),bound:[net(c.interval[0]),net(c.interval[1])],cost,breakeven,edge:c.p-breakeven};
}

export function reference(bars:Bar[],fallback:number) {
  let acc=0;
  for(let i=1;i<bars.length;i++){
    const b=bars[i]!,prev=bars[i-1]!.c;
    const tr=Math.max(b.h,prev)-Math.min(b.l,prev);
    acc=i<=14?acc+tr/14:(13*acc+2*tr)/15;
  }
  return bars.length>=15&&Number.isFinite(acc)&&acc>0?{value:acc,method:"EWMA true range"}:{value:fallback,method:"ATR fallback"};
}

export function checks(symbol:string,tf:string,now:number,close:number,span:number,market:Market,offHours:boolean|null,config:Policy){
  const codes:Code[]=[];
  if(["5m","15m"].includes(tf)||(symbol.startsWith("XA")&&span<=3600000))codes.push("COST_DOMINATED");
  else if(!["1h","4h","1d"].includes(tf))codes.push("TIMEFRAME");
  if(!market.status||(symbol.startsWith("XA")&&offHours==null))codes.push("UNKNOWN_MARKET");
  if((market.status&&market.status!=="TRADING")||offHours===true)codes.push("CLOSED");
  const fresh=(t:number|undefined,age:number)=>t!=null&&now>=t&&now-t<=age;
  if(!fresh(close,span-1)||!fresh(market.quoteAt,60000)||!fresh(market.observed,60000)||!fresh(market.listingAt,90000))codes.push("STALE");
  if(!(market.spread!=null&&market.spread>=0&&market.spread<=config.maxSpread&&market.depth!=null&&market.depth>=config.minDepth))codes.push("LIQUIDITY");
  return codes;
}

export function buildPlans(bars:Bar[],atr:number,config:Policy,market:Market,dev:Development|undefined,alignment:number,id:(x:unknown)=>string){
  const ref=reference(bars,atr);
  const price=bars.at(-1)!.c;
  const tick=market.tick;
  const plans:Candidate[]=[];
  if(!tick||tick<=0||!Number.isFinite(tick)||!(ref.value>0))return {ref,plans};
  const entry=Math.round(price/tick)*tick;
  for(const side of ["long","short"] as const){
    const sign=side==="long"?1:-1;
    const recent=bars.slice(-20);
    const anchor=sign===1?Math.min(...recent.map(b=>b.l)):Math.max(...recent.map(b=>b.h));
    const needed=Math.max(1,config.minAtr)*ref.value;
    const allowance=config.maxCost/100+SIMULATED_SIDE_COST*sign;
    const units=allowance>0?Math.ceil(Math.max(needed,entry*2*SIMULATED_SIDE_COST/allowance)/tick):Infinity;
    const structural=units*tick>ref.value*config.maxAtr;
    const ticks=structural?Math.round(sign*(entry-anchor)/tick):units;
    const distance=ticks*tick;
    const stop=entry-sign*distance;
    const targets=[2,3,4].map(x=>entry+sign*x*distance);
    const codes:Code[]=[];
    if(!(ticks>0&&distance<entry/3&&entry>0&&stop>0&&targets.every(t=>t>0&&Number.isFinite(t))))continue;
    const payoff=barrierPayoff(entry,stop,targets[0]!);
    if(!payoff)continue;
    const cost=payoff.stopCost;
    if(distance<config.minAtr*ref.value||(!structural&&distance>config.maxAtr*ref.value)
      ||(structural&&Math.abs(stop-anchor)>tick*.501))codes.push("RISK");
    if(cost>config.maxCost/100+1e-12||payoff.win<=0)codes.push("COST");
    if(config.minRR>2)codes.push("REWARD");
    const cell=dev?.multiple===2?dev.sides[side]:undefined;
    const stats=cell?estimate(cell,2,cost,payoff.targetCost):undefined;
    if(!stats)codes.push("DEVELOPMENT");
    plans.push({id:id([side,entry,stop,targets,dev?.fingerprint,config]),side,entry,stop,targets,kind:"market",multiple:2,
      rr:[2,3,4],costShare:cost,score:null,estimate:stats,breakeven:stats?.breakeven,codes,
      aligned:alignment*sign>0,structural,reasons:codes.map(k=>messages[k])});
  }
  plans.sort((a,b)=>(b.estimate?.edge??-Infinity)-(a.estimate?.edge??-Infinity)||Number(b.aligned)-Number(a.aligned)||a.id.localeCompare(b.id));
  return {ref,plans};
}

export function classify(strict:Candidate|null,plans:Candidate[],blocked:Code[]){
  // Strict input is exclusively the existing policy result, never the descriptive grid.
  if(strict)return {tier:"Evidence-qualified" as Tier,best:strict,codes:[] as Code[]};
  const best=blocked.length?null:plans.find(c=>!c.reasons.length&&c.estimate)??null;
  const codes=best?[]:[...new Set<Code>([...blocked,...(plans.length?plans.flatMap(p=>p.codes??[]):["LEVELS" as Code])])];
  return {tier:best?discretionary:"No trade" as Tier,best,codes};
}
