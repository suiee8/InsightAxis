import { expect, it } from "vitest";
import { rank, sizeFor, positionItems } from "../lib/perp-plan";
import { evaluateCandidate } from "./perp-plan";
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

it("keeps cached context and receipt writes server-side",()=>{
  expect(allowedV1("learning/quant/frame","GET")).toBe(false);
  expect(allowedV1("learning/quant/snapshot","POST")).toBe(false);
  expect(allowedV1("learning/quant/track/"+"a".repeat(64),"POST")).toBe(true);
});
