import {readFileSync} from "node:fs";
import {engineFingerprint, replayDecisions, resample} from "../../packages/agent/src/replay";
import type {Bar} from "@insightaxis/indicators";

const [, , market, tf] = process.argv;
if (!market) console.log(engineFingerprint("resampled"));
else {
  const bytes = readFileSync(0);
  const fine: Bar[] = [];
  for (let i=0; i<bytes.length; i+=56) {
    const [t,o,h,l,c,v,bv] = Array.from({length:7}, (_,j)=>bytes.readDoubleLE(i+8*j)) as [number,number,number,number,number,number,number];
    if ((i && t!==fine.at(-1)!.t+300000) || (t>=Date.UTC(2025,2,1) && t<Date.UTC(2026,10,1))) throw Error("invalid era");
    fine.push({t,o,h,l,c,v,bv,closed:true});
  }
  const tfMs = tf==="5m"?300000:900000;
  const bars = tf==="5m"?fine:resample(fine,300000,tfMs);
  const decisions = await replayDecisions({
    instrument:{venue:"binance",symbol:market.slice(0,3)+"/USDT:USDT",marketType:"perp",
      assetClass:market.startsWith("XA")?"commodity":"crypto",precision:market==="BTCUSDT"?1:2,
      transport:"relay",delayed:false},
    timeframe:tf!,tfMs,bars,step:49
  });
  console.log(JSON.stringify(decisions.map(d=>[d.createdAt,d.plan])));
}
