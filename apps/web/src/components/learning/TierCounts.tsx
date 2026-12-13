"use client";

import {useEffect,useState} from "react";

type Counts={observations:number;logged:number;settled:number;comparable:number;netSum:number;first?:number;last?:number;nextDue:number|null};
type Ledger={clock:number;fingerprint:string;tiers:Record<string,Counts>};
const utc=(ms:number)=>new Date(ms).toISOString().slice(0,19).replace("T"," ")+" UTC";

export function TierCounts({revision=""}:{revision?:string}){
  const [ledger,setLedger]=useState<Ledger|null>(null);
  useEffect(()=>{
    const c=new AbortController();
    async function refresh(){
      try{
        const r=await fetch("/api/v1/learning/quant/manual",{signal:c.signal,cache:"no-store"});
        const body=await r.json();
        if(!c.signal.aborted)setLedger(r.ok&&body.tiers?body:null);
      }catch{if(!c.signal.aborted)setLedger(null);}
    }
    void refresh();
    const timer=setInterval(refresh,30000);
    return ()=>{clearInterval(timer);c.abort();};
  },[revision]);
  return <details className="tier-counts" open>
    <summary>Forward observations by tier</summary>
    {ledger?<><p>Local paper journal · {utc(ledger.clock)}</p>
    {Object.entries(ledger.tiers).map(([label,c])=><div key={label}>
      <strong>{label}</strong>
      <p>{c.observations} analyses · {c.logged} logged · {c.settled} settled · {c.comparable} comparable
        {c.comparable>0 && " · "+(c.netSum/c.comparable).toFixed(3)+" mean net R"}
        {c.first&&c.last && <><br/>{utc(c.first)} – {utc(c.last)}</>}
        {c.nextDue && <><br/>Next settlement check {utc(c.nextDue)}</>}</p>
    </div>)}
    <p>Counts include repeat analyses. Only explicit paper actions create outcomes. They cannot promote a policy. Journal fingerprint <code>{ledger.fingerprint}</code></p></>:<p>Waiting for the local journal.</p>}
  </details>;
}
