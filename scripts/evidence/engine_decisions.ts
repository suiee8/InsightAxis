// Offline engine-only bridge. Input contains only the registered pre-holdout data.
import { readFileSync } from "node:fs";
import { prepare } from "../../packages/agent/src/analyze";
import { engineOutput } from "../../packages/agent/src/engineVerdict";
import { planFacts } from "../../packages/agent/src/plans";
import { engineFingerprint, REPLAY_MTF_BARS, REPLAY_WINDOW } from "../../packages/agent/src/replay";
import { validate } from "../../packages/agent/src/validator";
import type { Bar } from "@insightaxis/indicators";

interface Input {
  symbol: string;
  market: "spot" | "um";
  timeframe: "4h" | "1d";
  bars: Bar[];
  daily: Bar[];
  start: number;
  end: number;
}

const DAY = 86_400_000;
const input: Input = JSON.parse(readFileSync(0, "utf8"));
if (
  input.start !== Date.UTC(2022, 9, 1) || input.end !== Date.UTC(2025, 2, 10) ||
  [...input.bars, ...input.daily].some((bar) => bar.t >= input.end)
) {
  throw new Error("Input reaches outside the registered development window");
}

const tfMs = input.timeframe === "1d" ? DAY : DAY / 6;
const coreSymbol = input.symbol.replace(/USDT$/, "/USDT");
const instrument = {
  venue: "binance",
  symbol: input.market === "spot" ? coreSymbol : coreSymbol + ":USDT",
  marketType: input.market === "spot" ? "spot" : "perp",
  assetClass: "crypto",
  precision: 8,
  delayed: false,
} as const;

console.log(JSON.stringify({ engine: engineFingerprint("own") }));
let dailyCount = 0;
for (let i = 0; i < input.bars.length; i++) {
  const bar = input.bars[i];
  const close = bar.t + tfMs;
  if (close < input.start || close >= input.end) continue;
  while (dailyCount < input.daily.length && input.daily[dailyCount].t + DAY <= close) dailyCount++;
  // Match the app replay analysis window and keep lower timeframes out of the verdict.
  const mtf = input.timeframe === "4h"
    ? [{ timeframe: "1d", bars: input.daily.slice(Math.max(0, dailyCount - REPLAY_MTF_BARS), dailyCount) }]
    : [];
  const prepared = await prepare({
    instrument,
    bars: input.bars.slice(Math.max(0, i + 1 - REPLAY_WINDOW), i + 1),
    timeframe: input.timeframe,
    tfMs,
    mtf,
    lastPrice: bar.c,
    now: close,
    llm: null,
    strongGate: null,
  });
  const decision = engineOutput(prepared.packet);
  const checked = validate(decision, prepared.packet);
  if (checked.issues.length > 0) {
    throw new Error(`Engine output failed validation at ${close}: ${JSON.stringify(checked.issues)}`);
  }
  const plan = prepared.packet.plans.find((p) => p.id === decision.plan_id);
  if (!plan) continue;
  const facts = new Map(prepared.packet.facts.map((fact) => [fact.id, fact]));
  const prices = planFacts(plan, facts);
  const direction = plan.side === "long" ? "bull" : "bear";
  const confluence = prepared.results.filter((tool) =>
    tool.signals.some((signal) => signal.dir === direction && signal.weight > 0)
  ).length;
  console.log(JSON.stringify({
    close,
    side: plan.side === "long" ? 1 : -1,
    entry: prices.entry,
    stop: prices.stop,
    target: prices.targets[0],
    invalidation: prices.invalidation,
    confluence,
  }));
}
