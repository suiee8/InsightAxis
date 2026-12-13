import { readFileSync } from "node:fs";
import { engineFingerprint, replayDecisions } from "../../packages/agent/src/replay";
import type { Bar } from "@insightaxis/indicators";

const [, , symbol, tf] = process.argv;
const steps = new Map(["1m","3m","5m","15m","30m","1h","2h","4h","6h","12h","1d"].map(x=>[x,parseInt(x)*60000*(x.endsWith("h")?60:x.endsWith("d")?1440:1)] as const));
if (!symbol) {
  console.log(engineFingerprint("resampled"));
} else {
  const tfMs = steps.get(tf ?? "");
  if (!tfMs || !tf || !["BTCUSDT","ETHUSDT","XAUUSDT","XAGUSDT"].includes(symbol)) throw Error("Unregistered input");
  const data = readFileSync(0);
  if (data.length % 56) throw Error("Partial row");
  const bars: Bar[] = [];
  for (let i=0; i<data.length; i+=56) {
    const [t,o,h,l,c,v,bv] = Array.from({length:7}, (_,j)=>data.readDoubleLE(i+8*j)) as [number,number,number,number,number,number,number];
    if (!Number.isSafeInteger(t) || t%tfMs || t<Date.UTC(2026,10,1) || t+tfMs>Date.now()
        || (i && bars.at(-1)!.t+tfMs!==t)) throw Error("Invalid interval or era");
    bars.push({t,o,h,l,c,v,bv,closed:true});
  }
  const skip = Number(process.argv[4] ?? 0);
  if (!Number.isSafeInteger(skip) || skip<0 || Math.ceil((bars.length-119)/49)-skip>128) throw Error("Batch");
  const higher = process.argv[5] ? Object.entries(JSON.parse(readFileSync(process.argv[5], "utf8")) as Record<string, number[][]>).map(([timeframe,rows])=>({
    timeframe,bars:rows.map(([t,o,h,l,c,v,bv])=>({t,o,h,l,c,v,bv,closed:true}))
  })) : undefined;
  const decisions = await replayDecisions({
    instrument:{venue:"binance",symbol:symbol.slice(0,3)+"/USDT:USDT",marketType:"perp",assetClass:symbol.startsWith("XA")?"commodity":"crypto",
      precision:symbol==="BTCUSDT"?1:2,transport:"relay",delayed:false},
    timeframe:tf,tfMs,bars,higher,step:49,completed:Array(skip).fill(null),
  });
  console.log(JSON.stringify(decisions.slice(skip).map(d=>[d.createdAt,d.plan])));
}
