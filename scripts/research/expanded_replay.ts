/** Replay contiguous historical Binance spot candles only. No live ledger writes. */
import { readFileSync } from "node:fs";
import type { Bar } from "@insightaxis/indicators";
import { engineFingerprint, replayDecisions } from "../../packages/agent/src/replay";

const [, , symbol, timeframe] = process.argv;
const tfMs = new Map([["1h", 3600000], ["4h", 14400000]]).get(timeframe ?? "");
if (!symbol || !["BTCUSDT", "ETHUSDT"].includes(symbol) || !timeframe || !tfMs) {
  throw Error("Invalid historical spot market");
}
const input = readFileSync(0);
if (input.length % 56 || input.length === 0) throw Error("Invalid bar payload");
const bars: Bar[] = [];
for (let i = 0; i < input.length; i += 56) {
  const [t, o, h, l, c, v, bv] = Array.from({ length: 7 }, (_, j) =>
    input.readDoubleLE(i + j * 8)
  ) as [number, number, number, number, number, number, number];
  if (!Number.isSafeInteger(t) || t % tfMs || t < Date.UTC(2017, 7, 1) ||
    t + tfMs > Date.UTC(2025, 2, 1) || (i && bars.at(-1)!.t + tfMs !== t) ||
    ![o, h, l, c, v, bv].every(Number.isFinite) ||
    !(l > 0 && l <= Math.min(o, c) && h >= Math.max(o, c) && bv >= 0 && bv <= v + 1e-7)) {
    throw Error("Invalid historical spot candle");
  }
  bars.push({t, o, h, l, c, v, bv, closed: true});
}
const decisions = await replayDecisions({
  instrument: {venue: "binance", symbol: symbol.slice(0, 3) + "/USDT", marketType: "spot",
    assetClass: "crypto", precision: 2, transport: "direct", delayed: false},
  timeframe, tfMs, bars, step: 1,
});
console.log(JSON.stringify({
  engine: engineFingerprint("resampled"),
  count: decisions.length,
  proposals: decisions.filter(d => d.plan && d.plan.side === "long").map(d => [
    d.createdAt, d.plan!.entry, d.plan!.stop, d.plan!.target1, d.plan!.invalidation,
    d.confidenceScore, d.setup,
  ]),
}));
