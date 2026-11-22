import { createHash } from "node:crypto";
import type { Computed } from "./engines";
import { INDICATOR_LABELS } from "./engines";
import { AGENT_VERSION, FactSink } from "./facts";
import type { Evidence, Fact, Flags, Packet, Plan, Signal, ToolContext, ToolResult, Unavailable } from "./types";

export function evidenceOf(signals: readonly Signal[]): Evidence {
  let bull = 0;
  let bear = 0;
  for (const s of signals) (s.dir === "bull" ? (bull += s.weight) : (bear += s.weight));
  const tot = bull + bear;
  return { bull: round(bull), bear: round(bear), balance: tot > 0 ? round((bull - bear) / tot) : 0, count: signals.length };
}

const round = (x: number): number => Math.round(x * 1000) / 1000;

export function flagsOf(results: readonly ToolResult[]): Flags {
  const ew = results.find((r) => r.tool === "elliott_wave");
  const reasons = ((ew?.data as { reasons?: { code: string; text: string }[] } | undefined)?.reasons ?? []).slice();
  const low = Boolean((ew?.data as { low?: boolean } | undefined)?.low);
  return { unmodelledStructurePossible: reasons.length > 0, unmodelledReasons: reasons, ewRelativeScoreLow: low };
}

/** Stable JSON: object keys sorted, so the same packet always has the same hash. */
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(x) ?? "null";
}

export function hashPacket(p: Packet): string {
  return createHash("sha256").update(canonical(p)).digest("hex");
}

export function buildPacket(ctx: ToolContext, c: Computed, h: Computed | null, results: readonly ToolResult[], plans: Plan[], toolNames: string[]): Packet {
  const signals = results.flatMap((r) => r.signals);
  const evidence = evidenceOf(signals);
  const ev = new FactSink("evidence", ctx.instrument.precision);
  ev.add("evidence.balance", "Evidence balance (-1 all bearish, 1 all bullish)", evidence.balance, "ratio");
  ev.add("evidence.signals", "Signals counted", evidence.count, "int");
  // Scenario weights: each side's share of the signal weight. A relative weight, uncalibrated, never a probability.
  const tot = evidence.bull + evidence.bear;
  const longW = tot > 0 ? Math.round((100 * evidence.bull) / tot) : 50;
  ev.add("scenario.long.weight", "Long scenario: share of the signal weight", longW, "weight");
  ev.add("scenario.short.weight", "Short scenario: share of the signal weight", 100 - longW, "weight");
  const facts: Fact[] = [];
  const seen = new Set<string>();
  for (const f of [...results.flatMap((r) => r.facts), ...ev.facts]) {
    if (seen.has(f.id)) throw new Error(`duplicate fact id ${f.id}`);
    seen.add(f.id);
    facts.push(f);
  }
  const unavailable: Unavailable[] = [];
  for (const u of results.flatMap((r) => r.unavailable)) if (!unavailable.some((x) => x.id === u.id)) unavailable.push(u);
  const enginesUsed = [
    { id: "indicators", version: c.versions.indicators },
    { id: "patterns", version: c.versions.patterns },
    { id: "ew-engine", version: c.versions.ewEngine },
    ...(h ? [{ id: "higher-timeframe", version: AGENT_VERSION }] : []),
    ...toolNames.map((t) => ({ id: `tool:${t}`, version: AGENT_VERSION })),
  ];
  return {
    schema: "insightaxis.packet/1",
    asOf: { t: ctx.bars[ctx.bars.length - 1]?.t ?? 0, iso: new Date(ctx.bars[ctx.bars.length - 1]?.t ?? 0).toISOString() },
    instrument: {
      symbol: ctx.instrument.symbol,
      venue: ctx.instrument.venue,
      timeframe: ctx.timeframe,
      assetClass: ctx.instrument.assetClass,
      marketType: ctx.instrument.marketType,
      delayed: ctx.instrument.delayed,
      precision: ctx.instrument.precision,
    },
    enginesUsed,
    unavailable,
    flags: flagsOf(results),
    facts,
    signals,
    evidence,
    plans,
    labels: INDICATOR_LABELS,
  };
}
