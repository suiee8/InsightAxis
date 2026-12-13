import { readFileSync } from "node:fs";
import { engineFingerprint, replayDecisions } from "../../packages/agent/src/replay";
import type { Bar } from "@insightaxis/indicators";

const [, , symbol, tf] = process.argv;
const steps = new Map([["1h", 3600000], ["4h", 14400000], ["1d", 86400000]]);
if (!symbol) {
  console.log(engineFingerprint("resampled"));
} else {
  const tfMs = steps.get(tf ?? "");
  if (!tfMs || !tf || !["BTCUSDT", "ETHUSDT"].includes(symbol)) throw Error("Unregistered input");
  const data = readFileSync(0);
  if (data.length % 56) throw Error("Partial row");
  const bars: Bar[] = [];
  for (let i=0; i<data.length; i+=56) {
    const [t,o,h,l,c,v,bv] = Array.from({length:7}, (_,j)=>data.readDoubleLE(i+8*j)) as [number,number,number,number,number,number,number];
    if (!Number.isSafeInteger(t) || t%tfMs || t<Date.UTC(2019,8,1) || t+tfMs>Date.UTC(2025,2,1)
        || (i && bars.at(-1)!.t+tfMs!==t)) throw Error("Invalid interval or era");
    bars.push({t,o,h,l,c,v,bv,closed:true});
  }
  const decisions = await replayDecisions({
    instrument:{venue:"binance",symbol:symbol.slice(0,3)+"/USDT:USDT",marketType:"perp",assetClass:"crypto",
      precision:symbol==="BTCUSDT"?1:2,transport:"relay",delayed:false},
    timeframe:tf,tfMs,bars,step:49,
  });
  console.log(JSON.stringify(decisions.map(d=>[d.createdAt,d.plan])));
}
