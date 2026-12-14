// Export only the public quote, instrument and recent bar routes for demo mode.
import { writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import markets from "../apps/api/src/insightaxis_api/market_registry.json" with {type:"json"};

const routes = {};
async function capture(name, params) {
  const q = new URLSearchParams(params);
  q.sort();
  const key = "/api/v1/" + name + "?" + q;
  const response = await fetch("http://127.0.0.1:8001" + key, {signal: AbortSignal.timeout(35000)});
  if (!response.ok) throw Error(key + " " + response.status);
  const data = await response.json();
  if (name === "candles") {
    if (!data.columns.ts.length || data.symbol !== params.symbol || data.timeframe !== params.timeframe ||
        data.stale || data.source !== "ccxt:binance") throw Error("Invalid snapshot " + key);
    Object.assign(data, {stale:true, has_more:false, delayed:true, source:"demo"});
  }
  routes[key] = data;
  return data;
}
const ids = markets.map(m => m.venue + ":" + m.symbol).join(",");
await capture("quotes", {ids});
for (const {symbol,venue} of markets) {
  const inst = await capture("instrument", {venue,symbol});
  for (const timeframe of inst.timeframes) {
    await capture("candles", {venue,symbol,timeframe,limit:"500",format:"columns"});
    console.log(symbol,timeframe);
  }
}
const bytes = JSON.stringify({source:"demo",publishedAt:new Date().toISOString(),routes});
await writeFile("artifacts/public-demo.json",bytes);
console.log(createHash("sha256").update(bytes).digest("hex"));
