import type { Tier, Code, Policy, Estimate, Market, Development } from "./plan-quality";
import type { OverlayItem } from "@insightaxis/agent";

export type ModelStatus = { model:string; status:"enabled"|"disabled"|"unavailable"; reason:string; valid:boolean; trials:string[] };
export type PlanScore = { probability:number; interval:[number, number]; expected:number; bound:[number,number]; n:number };
export type Barrier = {
  comparableByFold?:number[]; ambiguous?:number; missingFunding?:number; cost?:number;
  trial:string; side:"long"|"short"; multiple:number; n:number; matched:number; probability:number;
  interval?:[number,number]; expected?:number; bound?:[number,number]; stress?:number;
  start:number; last:number; mae:number[]; mfe:number[]; reason:string; carry?:number;
};
export type Candidate = {
  codes?:Code[]; estimate?:Estimate; aligned?:boolean; structural?:boolean;
  base?:Barrier; breakeven?:number; multiple?:number;
  id:string; side:"long"|"short"; kind:"market"|"limit"; entry:number; stop:number;
  targets:number[]; rr:number[]; costShare:number; score:PlanScore|null; reasons:string[];
};
export type ReplaySupport = {
  trial:string; end:number; bars:number; pairs:number; days:number; folds:number[];
  fills:number[]; guarded:number; active:number; funded:number; blockers:string[];
};
export type PaperPlan = {
  tier:Tier; best:Candidate|null; codes:Code[]; policy:Policy; development?:Development;
  reference:{method:string;value:number}; market:Market;
  replays?:ReplaySupport[];
  geometry?:{strictReasons:string[][];tested:number; feasible:number; volatilityFloorATR:number|null};
  id:string; saved:boolean; asOf:number; symbol:string; timeframe:string; observed:number; verdict:string;
  context:Record<string,number|null>; offHours:boolean|null; calendar:string; regime:string; trend:string;
  levels:number[]; atr:number; sigma:number|null; candidates:Candidate[]; chosen:Candidate|null;
  models:ModelStatus[]; report:string|null; hash:string; fingerprint:string; n:number; start:number;
  source:string; summary:string|null; overlay:OverlayItem[]; reasons:string[];
  preview?:Candidate|null; ewmaDays?:number;
};

export function rank(rows:Candidate[]) {
  return [...rows].sort((a,b) => Number(!!a.reasons.length)-Number(!!b.reasons.length)
    || (b.score?.bound[0] ?? -Infinity)-(a.score?.bound[0] ?? -Infinity)
    || a.costShare-b.costShare || a.id.localeCompare(b.id));
}

export function positionItems(plan:Candidate, from:number, preview=false): OverlayItem[] {
  const prefix = preview ? "Preview " : "";
  const facts = [plan.id];
  const lines = [plan.entry,plan.stop,...plan.targets].map((price,i):OverlayItem => ({
    id:"position."+i,group:"position",kind:"line",tone:i===0?"entry":i===1?"stop":"target",from,price,facts,
    label:prefix+(i===0?"Entry":i===1?"Stop":`TP${i-1} · ${plan.rr[i-2]!.toFixed(2)}R`)+" "+price.toLocaleString("en-US",{maximumFractionDigits:8})
  }));
  for (const tone of ["risk","reward"] as const) {
    const p = tone==="risk"?plan.stop:plan.targets[0]!;
    lines.push({id:"position."+tone,group:"position",kind:"zone",tone,from,facts,
      low:Math.min(p,plan.entry),high:Math.max(p,plan.entry),label:prefix+tone});
  }
  return lines;
}

export function sizeFor(plan:Candidate, account:number, pct:number, context:PaperPlan["context"]) {
  const {lot,multiplier} = context;
  if (!lot || !multiplier || !(account>0 && pct>0 && pct<=1 && Number.isFinite(account))) return null;
  const loss = (Math.abs(plan.entry-plan.stop)+.0012*(plan.entry+plan.stop))*multiplier;
  const lots = Math.floor(Math.min(account*pct/100/loss,account/(plan.entry*multiplier))/lot);
  return lots>0 ? lots*lot : null;
}
