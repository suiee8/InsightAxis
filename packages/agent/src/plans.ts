import type { Candidate, DegreeId } from "@insightaxis/ew-engine";
import { type Computed } from "./engines";
import { AGENT_VERSION, FactSink } from "./facts";
import type { EwData, LevelsData } from "./tools";
import type { Fact, Plan, ToolContext, ToolResult } from "./types";

export const MIN_STOP_ATR = 0.5;
export const MIN_RR1 = 1.0;
export const FALLBACK_STOP_ATR = 1.5;
export const STOP_BUFFER_ATR = 0.25;
export const MAX_STOP_ATR = 5;
export const ENTRY_ZONE_ATR = 0.25;

interface Pick {
  price: number;
  basis: string;
  /** Set when the stop sits beyond an Elliott Wave invalidation level: the level itself. */
  inv?: number;
}

/**
 * Trade plans are tool output. The model never invents an entry, stop or target: it chooses one of these or none.
 * Entry is the last price. The stop sits beyond the nearest structural level that is at least 0.5 ATR away
 * (zone edge, unswept swing, Elliott Wave invalidation), else 1.5 ATR. Targets are the next levels in the
 * direction of the trade, else ATR multiples. A plan is valid when the stop is at least 0.5 ATR away and the
 * first target pays at least 1R.
 */
export function plansTool(ctx: ToolContext, c: Computed, results: ToolResult[]): { result: ToolResult; plans: Plan[] } {
  const s = new FactSink("trade_plans", ctx.instrument.precision);
  const price = ctx.lastPrice;
  const a = c.atr[c.n - 1] as number;
  const levels = results.find((r) => r.tool === "key_levels")?.data as unknown as LevelsData | undefined;
  const ew = results.find((r) => r.tool === "elliott_wave")?.data as unknown as EwData | undefined;
  const chart = results.find((r) => r.tool === "patterns")?.facts;
  const plans: Plan[] = [];
  if (!(a > 0) || !Number.isFinite(a)) {
    return { result: { tool: "trade_plans", version: AGENT_VERSION, facts: [], signals: [], unavailable: [] }, plans };
  }
  const ewCands = (Object.values(ew?.top ?? {}) as (Candidate | undefined)[]).filter((x): x is Candidate => !!x);
  const chartDir = chart?.find((f) => f.id === "chart.dir")?.value;
  const chartTarget = chart?.find((f) => f.id === "chart.target")?.value;

  for (const side of ["long", "short"] as const) {
    const long = side === "long";
    const stops: Pick[] = [];
    const buf = STOP_BUFFER_ATR * a;
    const supports = long ? levels?.sup : levels?.res;
    for (const l of supports ?? []) stops.push({ price: long ? l.price - buf : l.price + buf, basis: `beyond the ${l.kind}` });
    if (levels?.inZone && ((long && levels.inZone.side === "demand") || (!long && levels.inZone.side === "supply"))) {
      stops.push({ price: long ? levels.inZone.bottom - buf : levels.inZone.top + buf, basis: `beyond the ${levels.inZone.side} zone price is in` });
    }
    for (const cand of ewCands) {
      const inv = cand.invalidation;
      if (long && inv.side === "below" && inv.price < price) stops.push({ price: inv.price - buf * 0.2, inv: inv.price, basis: "beyond the Elliott Wave invalidation level" });
      if (!long && inv.side === "above" && inv.price > price) stops.push({ price: inv.price + buf * 0.2, inv: inv.price, basis: "beyond the Elliott Wave invalidation level" });
    }
    const usable = stops
      .map((p) => ({ ...p, dist: long ? price - p.price : p.price - price }))
      .filter((p) => p.dist >= MIN_STOP_ATR * a && p.dist <= MAX_STOP_ATR * a)
      .sort((x, y) => x.dist - y.dist);
    const chosen: Pick = usable[0] ?? { price: long ? price - FALLBACK_STOP_ATR * a : price + FALLBACK_STOP_ATR * a, basis: "1.5 ATR from entry (no structural level at a usable distance)" };
    const risk = Math.abs(price - chosen.price);

    const targets: Pick[] = [];
    for (const l of (long ? levels?.res : levels?.sup) ?? []) targets.push({ price: l.price, basis: `the ${l.kind}` });
    for (const cand of ewCands) {
      const t = cand.targets[0];
      if (t && (long ? t.price > price : t.price < price)) targets.push({ price: t.price, basis: "the first Elliott Wave target" });
    }
    if (typeof chartTarget === "number" && ((long && chartDir === "up") || (!long && chartDir === "down")) && (long ? chartTarget > price : chartTarget < price)) {
      targets.push({ price: chartTarget, basis: "the chart pattern's measured move" });
    }
    const ahead = targets
      .map((t) => ({ ...t, dist: long ? t.price - price : price - t.price }))
      .filter((t) => t.dist >= 0.5 * a)
      .sort((x, y) => x.dist - y.dist);
    const picked: Pick[] = [];
    for (const t of ahead) if (!picked.some((p) => Math.abs(p.price - t.price) < 0.5 * a)) picked.push(t);
    const tg = picked.slice(0, 3);
    // Fill up with ATR multiples so every plan has three targets.
    for (const m of [2, 3.5, 5]) {
      if (tg.length >= 3) break;
      const px = long ? price + m * a : price - m * a;
      if (!tg.some((p) => Math.abs(p.price - px) < 0.5 * a)) tg.push({ price: px, basis: `${m} ATR from entry` });
    }
    tg.sort((x, y) => (long ? x.price - y.price : y.price - x.price));

    const id = side;
    const entry = s.add(`plan.${id}.entry`, `${side} plan entry (last price)`, price, "price");
    // Entry zone: from the last price back towards the stop by a quarter ATR, never more than a third of the risk.
    // Reward to risk is quoted from the last price, the worse end of the zone.
    const depth = Math.min(ENTRY_ZONE_ATR * a, risk / 3);
    const far = long ? price - depth : price + depth;
    const entryLow = s.add(`plan.${id}.entry_low`, `${side} plan entry zone, low end`, long ? far : price, "price");
    const entryHigh = s.add(`plan.${id}.entry_high`, `${side} plan entry zone, high end`, long ? price : far, "price");
    const stop = s.add(`plan.${id}.stop`, `${side} plan stop`, chosen.price, "price");
    s.add(`plan.${id}.risk_atr`, `${side} plan stop distance in ATR`, risk / a, "ratio");
    const invalidation = chosen.inv !== undefined ? s.add(`plan.${id}.invalidation`, `${side} plan: Elliott Wave invalidation level`, chosen.inv, "price") : null;
    const tIds: string[] = [];
    const rIds: string[] = [];
    tg.forEach((t, i) => {
      tIds.push(s.add(`plan.${id}.t${i + 1}`, `${side} plan target ${i + 1}`, t.price, "price"));
      rIds.push(s.add(`plan.${id}.rr${i + 1}`, `${side} plan reward to risk at target ${i + 1}`, Math.abs(t.price - price) / risk, "ratio"));
    });
    const rr1 = Math.abs((tg[0] as Pick).price - price) / risk;
    const valid = risk >= MIN_STOP_ATR * a && rr1 >= MIN_RR1;
    plans.push({
      id,
      side,
      valid,
      entry,
      entryLow,
      entryHigh,
      stop,
      invalidation,
      targets: tIds,
      rr: rIds,
      notes: [`Stop ${chosen.basis}.`, ...tg.map((t, i) => `Target ${i + 1} is ${t.basis}.`), ...(valid ? [] : ["Not valid: the first target pays less than 1R or the stop is under half an ATR."])],
    });
  }
  return { result: { tool: "trade_plans", version: AGENT_VERSION, facts: s.facts, signals: [], unavailable: [] }, plans };
}

export function planFacts(plan: Plan, byId: Map<string, Fact>): { entry: number; entryZone: [number, number]; stop: number; invalidation: number | null; targets: number[]; rr: number[] } {
  const num = (id: string): number => Number(byId.get(id)?.value);
  return { entry: num(plan.entry), entryZone: [num(plan.entryLow), num(plan.entryHigh)], stop: num(plan.stop), invalidation: plan.invalidation ? num(plan.invalidation) : null, targets: plan.targets.map(num), rr: plan.rr.map(num) };
}

export type { DegreeId };
