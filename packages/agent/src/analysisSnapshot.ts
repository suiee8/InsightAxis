import { createHash } from "node:crypto";
import { Adx, type AdxValue, type Bar } from "@insightaxis/indicators";
import type { Packet } from "./types";

export interface AnalysisSnapshot {
  version: 1;
  packet: Packet | { schema: Packet["schema"]; facts: Pick<Packet["facts"][number], "id" | "value">[]; evidence: Packet["evidence"]; enginesUsed: Packet["enginesUsed"] };
  inputs: { timeframe: string; count: number; first: number | null; last: number | null; sha256: string }[];
  lastClosedPrice: number;
  regime: "long" | "short" | "neutral" | null;
  volatilityPercentile: number | null;
  higherRegime: { timeframe: string; regime: "long" | "short" | "neutral" | null } | null;
}

const regimeOf = (adx: unknown, plus: unknown, minus: unknown): AnalysisSnapshot["regime"] =>
  typeof adx === "number" && typeof plus === "number" && typeof minus === "number" &&
    [adx, plus, minus].every(Number.isFinite) ?
    (adx < 25 || plus === minus ? "neutral" : plus > minus ? "long" : "short") : null;

export function captureAnalysis(
  packet: Packet, atr: readonly number[], chart: { timeframe: string; bars: readonly Bar[] },
  secondary: readonly { timeframe: string; bars: readonly Bar[] }[], compact: boolean,
): AnalysisSnapshot {
  const facts = packet.facts.map(({ id, value }) => ({ id, value }));
  const lastClosedPrice = chart.bars.at(-1)!.c;
  const current = atr.at(-1)! / lastClosedPrice;
  const previous = atr.slice(0, -1).flatMap((value, i) =>
    Number.isFinite(value) ? [value / chart.bars[i]!.c] : []);
  const adx = facts.find(fact => fact.id === "adx14")?.value;
  const plus = facts.find(fact => fact.id === "adx.plus_di")?.value;
  const minus = facts.find(fact => fact.id === "adx.minus_di")?.value;
  const minutes = (timeframe: string) => Number.parseInt(timeframe, 10) *
    (timeframe.endsWith("d") ? 1440 : timeframe.endsWith("h") ? 60 : 1);
  const higher = [...secondary].sort((a, b) => minutes(b.timeframe) - minutes(a.timeframe))
    .find(item => minutes(item.timeframe) > minutes(chart.timeframe) && item.bars.length >= 30);
  const trend = new Adx(14);
  let htf: AdxValue | null = null;
  for (const bar of higher?.bars ?? []) htf = trend.next(bar);
  return {
    version: 1,
    packet: compact ? { schema: packet.schema, facts, evidence: packet.evidence, enginesUsed: packet.enginesUsed } : packet,
    inputs: [chart, ...secondary].map(({ timeframe, bars }) => ({
      timeframe, count: bars.length, first: bars[0]?.t ?? null, last: bars.at(-1)?.t ?? null,
      sha256: createHash("sha256").update(JSON.stringify(bars)).digest("hex"),
    })),
    lastClosedPrice, regime: regimeOf(adx, plus, minus),
    higherRegime: higher && htf ? {
      timeframe: higher.timeframe, regime: regimeOf(htf.adx, htf.plusDi, htf.minusDi),
    } : null,
    volatilityPercentile: previous.length >= 30 && Number.isFinite(current) ?
      100 * previous.filter(value => value <= current).length / previous.length : null,
  };
}
