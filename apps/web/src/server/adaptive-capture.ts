import type { AnalysisSnapshot, Verdict } from "@insightaxis/agent";
import { analysisLevels } from "./analysis-levels";
import type { Bar } from "@insightaxis/indicators";
import { timeframeMs, type AnalyzeRequest } from "./analysis-input";

export function capture(job: AnalyzeRequest & { close_at: number }, verdict: Verdict, snapshot: AnalysisSnapshot, bars: readonly Bar[], peerReturn: number | null, inputCutoff = job.close_at) {
  const facts = new Map(verdict.facts.map(fact => [fact.id, fact.value]));
  const number = (id: string): number | null => {
    const value = facts.get(id);
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  const last = bars.at(-1)!;
  const span = timeframeMs(job.timeframe);
  if (last.t + span !== job.close_at || snapshot.inputs.some(input => input.last !== null &&
      input.last + timeframeMs(input.timeframe as AnalyzeRequest["timeframe"]) > inputCutoff)) return null;
  const direction = snapshot.regime === "long" ? 1 : snapshot.regime === "short" ? -1 : 0;
  const window = bars.slice(-20);
  const totalVolume = window.reduce((sum, bar) => sum + bar.v, 0);
  const marketReturn = Math.log(last.c / window[0]!.c);
  const volumeRatio = totalVolume > 0 ? last.v * window.length / totalVolume : 0;
  const taker = totalVolume > 0 && window.every(bar => typeof bar.bv === "number")
    ? 2 * window.reduce((sum, bar) => sum + bar.bv!, 0) / totalVolume - 1 : null;
  const p = verdict.plan;
  const executable = p && (p.side === "long" || job.symbol.includes(":"));
  const champion = p && executable && p.targets.length ? { side: p.side, entry: p.entry, stop: p.stop,
    target1: p.targets[0]!, rr1: p.rr[0]!, invalidation: p.invalidation } : null;
  const candidates = [];
  if (champion && p && snapshot.volatilityPercentile !== null) {
    const sign = p.side === "long" ? 1 : -1;
    const stopLevels = sign > 0 ? "sup" : "res";
    const baseRisk = Math.abs(p.entry - p.stop);
    const atr = number("atr.14");
    const stops = [p.stop];
    if (atr && atr > 0) {
      for (const suffix of [1, 2, 3]) {
        const level = number(`lvl.${stopLevels}${suffix}`);
        if (level === null) continue;
        const stop = level - sign * 0.25 * atr;
        const distance = (p.entry - stop) * sign;
        if (stop > 0 && distance >= 0.5 * atr && distance <= 5 * atr && Math.abs(distance - baseRisk) >= 0.25 * atr)
          stops.push(stop);
        if (stops.length === 2) break;
      }
    }
    for (const stop of stops) for (const target of p.targets) {
      const room = (target - p.entry) * sign;
      const rr = room / Math.abs(p.entry - stop);
      if (rr >= 1 && (p.entry + target) * 0.0012 <= room * 0.25)
        candidates.push({ ...champion, stop, target1: target, rr1: rr });
    }
  }
  const fib = analysisLevels(bars, verdict, span).find(item => item.id === "fib.0.618");
  return { as_of: verdict.asOf, first_at: Math.min(...snapshot.inputs.flatMap(item => item.first === null ? [] : [item.first])),
    packet_hash: verdict.packetHash, inputs_hashes: snapshot.inputs.map(item => item.sha256),
    confidence: verdict.confidenceScore / 100,
    volatility: snapshot.volatilityPercentile === null ? null : snapshot.volatilityPercentile / 100,
    trend: direction, market_return: marketReturn, volume_ratio: volumeRatio, champion, candidates,
    context: { atr: number("atr.14"), higher: snapshot.higherRegime?.regime ?? null, fib: fib?.kind === "line" ? fib.price : null, setup: verdict.setup,
      entry_edge: p ? p.entryZone[p.side === "long" ? 0 : 1] : null,
      taker_imbalance: taker, funding_pct: number("deriv.funding"), open_interest: number("deriv.oi"),
      market_return: marketReturn, volume_ratio: volumeRatio,
      relative_return: peerReturn === null ? null : marketReturn - peerReturn } };
}
