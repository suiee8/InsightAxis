// Export only the public quote, instrument and recent bar routes for demo mode.
import { routes as schemas, saveJson } from "./export-data.mjs";
import { createHash } from "node:crypto";
import markets from "../apps/api/src/insightaxis_api/market_registry.json" with {type:"json"};

const routes = {};
async function capture(name, params) {
  const q = new URLSearchParams(params);
  q.sort();
  const key = "/api/v1/" + name + "?" + q;
  const response = await fetch("http://127.0.0.1:8001" + key, {signal: AbortSignal.timeout(35000)});
  if (!response.ok) throw Error(key + " " + response.status);
  const checked = schemas[name].safeParse(await response.json());
  if (!checked.success) throw Error("Unexpected response for " + key);
  const data = checked.data;
  if (name !== "quotes" && (data.venue !== params.venue || data.symbol !== params.symbol)) {
    throw Error("Mismatched snapshot market");
  }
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
const bytes = await saveJson("artifacts/public-demo.json", {source:"demo",publishedAt:new Date().toISOString(),routes});
console.log(createHash("sha256").update(bytes).digest("hex"));
