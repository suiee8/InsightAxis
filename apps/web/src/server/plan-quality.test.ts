import {it,expect} from "vitest";
import {buildPlans, checks, classify, defaults, discretionary, estimate, policy, reference, type Development} from "../lib/plan-quality";

const now=100000000;
const market={status:"TRADING",tick:.01,observed:now,listingAt:now,quoteAt:now,spread:10,depth:1000};
const bars=Array.from({length:35},(_,i)=>({t:i,c:100,o:100,h:101,l:99,v:1,closed:true}));
const cell={p:1/3,interval:[.01,.8] as [number,number],n:0,hits:0,fundingN:0,carry:null,priorShare:1,first:null,last:null,folds:[0,0,0]};
const dev:Development={scope:"fixture",hash:"fixture",fingerprint:"fixture",source:"fixture",weight:4,multiple:2,start:0,periodEnd:1,sides:{long:cell,short:cell}};
const {plans}=buildPlans(bars,2,defaults,market,dev,1,JSON.stringify);
const intervals={"1m":1,"3m":3,"5m":5,"15m":15,"30m":30,"1h":60,"2h":120,"4h":240,"6h":360,"12h":720,"1d":1440};
for(const s of ["BTC","ETH","XAU","XAG"])for(const [tf,min] of Object.entries(intervals)){
  it(s+" "+tf+" separates eligibility from strict evidence",()=>{
    const codes=checks(s,tf,now,now,min*60000,market,false,defaults);
    const open=min===240||min===1440||(min===60&&!s.startsWith("X"));
    expect(classify(null,plans,codes).tier).toBe(open?discretionary:"No trade");
    const strict=plans[1]!;
    expect(classify(strict,plans,codes)).toEqual({tier:"Evidence-qualified",best:strict,codes:[]});
    if([5,15].includes(min)||s.startsWith("X")&&min<=60)expect(codes).toContain("COST_DOMINATED");
  });
}
it("checks both sides, net costs, uncertainty, fallback and custom limits",()=>{
  expect(reference([],2).method).toBe("ATR fallback");
  expect(plans).toHaveLength(2);
  for(const p of plans){
    const d=p.side==="long"?2:-2;
    expect(p.stop).toBe(100-d);
    expect(p.targets).toEqual([100+2*d,100+3*d,100+4*d]);
    const atStop=.0012*(100+p.stop)/2;
    const atTarget=.0012*(100+p.targets[0]!)/2;
    expect(p.estimate?.net).toBeCloseTo(-(2*atStop+atTarget)/3,10);
    expect(p.breakeven).toBeCloseTo((1+atStop)/(3+atStop-atTarget),10);
    expect(estimate({...cell,p:p.breakeven!},2,atStop,atTarget).net).toBeCloseTo(0,10);
    expect(p.estimate?.bound[0]).toBeLessThan(0);
  }
  expect(estimate({...cell,carry:-.012},2,.1).net).toBeCloseTo(-.112);
  expect(estimate({...cell,carry:-.012},2,.1).breakeven).toBeCloseTo(1.112/3);
  expect(policy.bind(null,{minAtr:4})).toThrow();
  const rejected=buildPlans(bars,2,policy({minRR:3}),market,dev,0,JSON.stringify);
  expect(classify(null,rejected.plans,[]).codes).toContain("REWARD");
  expect(classify(null,[],[]).tier).toBe("No trade");
});
it("blocks stale, closed, unknown and thin markets",()=>{
  const codes=checks("BTC","1h",now,now-3600000,3600000,{...market,status:"BREAK",depth:999},false,defaults);
  expect(codes).toEqual(["CLOSED","STALE","LIQUIDITY"]);
  expect(checks("XAG","4h",now,now,14400000,market,null,defaults)).toContain("UNKNOWN_MARKET");
  expect(checks("XAG","4h",now,now,14400000,market,true,defaults)).toContain("CLOSED");
  expect(checks("BTC","1h",now,now,3600000,{...market,quoteAt:now-60001},null,defaults)).toContain("STALE");
});
it("rounds up to the first legal tick for the fee at each side's actual stop",()=>{
  const result=buildPlans(bars.slice(0,2),.6,defaults,market,dev,0,JSON.stringify);
  expect(result.plans).toHaveLength(2);
  for(const p of result.plans){
    const sign=p.side==="long"?1:-1;
    const distance=Math.abs(p.entry-p.stop);
    expect(distance).toBeCloseTo(sign===1?1.59:1.62);
    expect(p.costShare).toBeLessThanOrEqual(defaults.maxCost/100);
    const closer=p.stop+sign*market.tick;
    expect(.0012*(p.entry+closer)/Math.abs(p.entry-closer)).toBeGreaterThan(defaults.maxCost/100);
    expect(p.codes).not.toContain("COST");
  }
});
