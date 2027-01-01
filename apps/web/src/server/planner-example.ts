import { analyze, LEAN, MIN_RR1, MIN_STOP_ATR, type Verdict } from "@insightaxis/agent";
import { PUBLIC_LIVE } from "@/lib/config";
import { closedMarket } from "./market-read";
import candles from "./fixtures/engine-golden-candles.json";
import { timeframeMs } from "./analysis-input";

// A rejected candidate has no executable plan. Its measurements remain in the facts.
function explainReplay({ bias, evidence, facts, summary }: Verdict) {
  if (bias !== "no_trade" || Math.abs(evidence.balance) < LEAN) return summary;
  const side = evidence.balance > 0 ? "long" : "short";
  const measure = (name: string) => facts.find(f => f.id === `plan.${side}.${name}`)?.value;
  const reward = measure("rr1");
  const stop = measure("risk_atr");
  if (typeof reward !== "number" || typeof stop !== "number" ||
      !Number.isFinite(reward) || !Number.isFinite(stop) ||
      reward >= MIN_RR1 || stop < MIN_STOP_ATR) return summary;
  return `Evidence leans ${side} (balance ${evidence.balance.toFixed(2)}). ` +
    `The stop clears the minimum at ${stop.toFixed(2)} ATR, but the first target offers only ${reward.toFixed(2)}R. ` +
    `The plan requires at least ${MIN_RR1.toFixed(2)}R.`;
}

// Use the two final closes of the regression fixture. Only the prefix reaches
// the engine or the chart. No provider, live prices, sizing or ledger writes.
export async function sampleRead(count: number, history = candles) {
  const bars = history.slice(0, count).map(([t, o, h, l, c, v]) => ({
    t: t!, o: o!, h: h!, l: l!, c: c!, v: v!, closed: true,
  }));
  const tfMs = timeframeMs("1d");
  const verdict = await analyze({
    instrument: { venue: "binance", symbol: "BTC/USDT", marketType: "spot",
      assetClass: "crypto", precision: 2, delayed: false, transport: "direct" },
    timeframe: "1d", tfMs, bars, mtf: [], llm: null, now: bars.at(-1)!.t + tfMs,
  });
  const { biasLabel, plan, source } = verdict;
  const summary = explainReplay(verdict);
  return { count, bars: bars.slice(-48), biasLabel, summary, plan, source };
}

export type SampleRead = Awaited<ReturnType<typeof sampleRead>>;

let cached: Promise<SampleRead[]> | undefined;

export async function plannerExamples() {
  if (PUBLIC_LIVE) {
    try {
      const { bars } = await closedMarket({ venue: "binance", symbol: "BTC/USDT", timeframe: "1d" });
      const history = bars.map(b => [b.t,b.o,b.h,b.l,b.c,b.v]);
      return await Promise.all([sampleRead(history.length - 1,history), sampleRead(history.length,history)]);
    } catch { return []; }
  }
  return cached ??= Promise.all([sampleRead(candles.length - 1), sampleRead(candles.length)]);
}
