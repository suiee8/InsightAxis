import { readFileSync } from "node:fs";
import { engineFingerprint, replayDecisions } from "../../packages/agent/src/replay";
import type { Bar } from "@insightaxis/indicators";

const [, , symbol, timeframe, stride] = process.argv;
const tfMs = new Map([["5m",300000],["15m",900000],["1h",3600000],["4h",14400000]]).get(timeframe ?? "");
const step = Number(stride);
if (!symbol || !["BTCUSDT","ETHUSDT","XAUUSDT","XAGUSDT"].includes(symbol) ||
    !timeframe || !tfMs || !Number.isSafeInteger(step) || step < 1) throw Error("Bad replay scope");
const data = readFileSync(0);
const bars: Bar[] = [];
const metal = symbol.startsWith("XA");
for (let i=0; i<data.length; i+=56) {
  const [t,o,h,l,c,v,bv] = Array.from({length:7}, (_,j)=>data.readDoubleLE(i+8*j)) as [number,number,number,number,number,number,number];
  if (!Number.isSafeInteger(t) || t%tfMs || t+tfMs>Date.now() ||
      (t<Date.UTC(2026,10,1) && (metal || t<Date.UTC(2024,0,1) || t+tfMs>Date.UTC(2025,2,1))) ||
      (i && bars.at(-1)!.t+tfMs!==t)) throw Error("Invalid interval or era");
  bars.push({t,o,h,l,c,v,bv,closed:true});
}
const result = await replayDecisions({
  instrument:{venue:"binance",symbol:symbol.slice(0,3)+(metal?"/USDT:USDT":"/USDT"),
    marketType:metal?"perp":"spot",assetClass:metal?"commodity":"crypto",
    precision:2,transport:metal?"relay":"direct",delayed:false},
  timeframe,tfMs,bars,step
});
console.log(JSON.stringify({engine:engineFingerprint("resampled"),decisions:result}));
