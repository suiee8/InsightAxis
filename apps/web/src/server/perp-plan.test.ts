import { expect, it } from "vitest";
import { rank, sizeFor, positionItems } from "../lib/perp-plan";
import { summarizeLadder, barrierLadder, evaluateCandidate, ewma } from "./perp-plan";
import { allowedV1 } from "./guard";

it("maximizes supported lower net R, even when the other setup pays more at TP1",()=>{
  const geometry={id:"a",side:"long" as const,kind:"market" as const,entry:100,stop:98,targets:[103,104,105]};
  const score={n:80,probability:.61,interval:[.51,.71] as [number,number],expected:.7,bound:[.2,.9] as [number,number]};
  const a=evaluateCandidate(geometry,1,.01,score);
  const b=evaluateCandidate({...geometry,id:"b",targets:[106,107,108]},1,.01,{...score,bound:[.1,.99]});
  const c=evaluateCandidate({...geometry,id:"c"},1,.01,{...score,bound:[.3,.95],n:29});
  expect(rank([c,b,a]).map(r=>r.id)).toEqual(["a","b","c"]);
  expect(a.costShare).toBeCloseTo(.0012*203/3);
  expect(sizeFor(a,1000,.5,{lot:.1,multiplier:1})).toBeCloseTo(2.2);
  expect(sizeFor(a,1000,1.1,{lot:.1,multiplier:1})).toBeNull();
  expect(positionItems(a,1).map(i=>i.tone)).toEqual(["entry","stop","target","target","target","risk","reward"]);
});

it("shows the least negative lower bound and friction hurdle on either side",()=>{
  const sample={trial:"a",n:50,matched:48,start:1,last:2,reason:"preview",mae:[],mfe:[],probability:.41};
  const rows=barrierLadder(100,2,.01,[
    {...sample,side:"long",multiple:2,expected:-.05,bound:[-.45,.15]},
    {...sample,side:"short",multiple:1,expected:-.1,bound:[-.3,.1]}
  ],"5m");
  expect(rows[0]!.side).toBe("short");
  expect(rows[0]!.breakeven).toBeCloseTo((1+.0012*198/2)/2);
  expect(rows[1]!.breakeven).toBeCloseTo((1+.0012*204/2)/3);
  expect(rows.every(row=>row.reasons.length>0)).toBe(true);
});

it("keeps favorable descriptive history separate from calibrated approval",()=>{
  const sample={trial:"a",n:120,matched:120,start:1,last:2,reason:"preview",mae:[],mfe:[],probability:.8,
    side:"long" as const,multiple:2,expected:.6,bound:[.2,.9] as [number,number],comparableByFold:[40,40,40]};
  const rows=barrierLadder(100,3,.01,[sample],"1h");
  const result=summarizeLadder(rows);
  expect(result.chosen).toBeNull();
  expect(result.preview?.reasons).toContain("Calibrated evidence unavailable");
  expect(result.verdict).toBe("No trade");
  expect(result.reasons.join(" ")).not.toContain("not positive");
  expect(result.reasons.join(" ")).toContain("paired replay");
  const absent=summarizeLadder(barrierLadder(100,3,.01,[],"1h"));
  expect(absent.reasons[0]).toContain("history unavailable");
  const sparse=summarizeLadder(barrierLadder(100,3,.01,[{...sample,bound:undefined}],"1h"));
  expect(sparse.reasons[0]).toContain("comparable days");
});

it("requires three complete UTC days and the preceding five-minute close",()=>{
  const day=86400000;
  const bars=Array.from({length:1153},(_,i)=>({t:day+(i-1)*300000,o:1,h:2,l:1,c:1+i*.0001,v:1,closed:true}));
  expect(ewma(bars,300000,2*day).sigma).toBeNull();
  const first=ewma(bars,300000,4*day);
  expect(first.days).toBe(3);
  expect(first.sigma).toBeGreaterThan(0);
  bars[900]!.c=9999;
  expect(ewma(bars,300000,4*day)).toEqual(first);
  expect(ewma(bars.slice(1),300000,4*day).sigma).toBeNull();
  bars[280]!.t+=300000;
  expect(ewma(bars,300000,4*day).sigma).toBeNull();
});

it("distinguishes a volatility-distance rejection from absent model evidence",()=>{
  const rows=barrierLadder(100,1,.03,[],"1m");
  expect(summarizeLadder(rows).reasons.join(" ")).toContain("volatility distance");
  expect(rows.every(row=>row.reasons.includes("Calibrated evidence unavailable"))).toBe(true);
  expect(summarizeLadder(barrierLadder(100,4,.03,[],"1m")).reasons.join(" ")).not.toContain("volatility distance");
});

it("keeps cached context and receipt writes server-side",()=>{
  expect(allowedV1("learning/quant/evidence","GET")).toBe(true);
  expect(allowedV1("learning/quant/evidence","POST")).toBe(false);
  expect(allowedV1("learning/quant/frame","GET")).toBe(false);
  expect(allowedV1("learning/quant/snapshot","POST")).toBe(false);
  expect(allowedV1("learning/quant/track/"+"a".repeat(64),"POST")).toBe(true);
  expect(allowedV1("learning/quant/manual/"+"a".repeat(64)+"/"+"1".repeat(64),"POST")).toBe(true);
  expect(allowedV1("learning/quant/manual/bad/bad","POST")).toBe(false);
});
