import type { OverlayItem, Verdict } from "@insightaxis/agent";
import { Atr, type Bar } from "@insightaxis/indicators";
import { SwingDetector, type Series } from "@insightaxis/patterns";

export function analysisLevels(bars: readonly Bar[], verdict: Verdict, tfMs: number): OverlayItem[] {
  const items: OverlayItem[] = [];
  const plan = verdict.plan;
  if (plan) {
    const target = plan.targets[0];
    const entryFact = `plan.${plan.side}.entry`;
    const display = verdict.adaptive?.action === "adjusted" ? String(plan.entry) : verdict.facts.find(fact => fact.id === entryFact)?.display ?? String(plan.entry);
    items.push({ id: "plan.entry", group: "plan", kind: "line", tone: "entry", label: `Entry ${display}`,
      from: verdict.asOf, price: plan.entry, facts: [entryFact] });
    for (const [tone, price, fact] of [["risk", plan.stop, "stop"], ["reward", target, "t1"]] as const) {
      if (price === undefined) continue;
      items.push({ id: `plan.${tone}`, group: "plan", kind: "zone", tone, label: tone === "risk" ? "Risk area" : "Reward area", from: verdict.asOf,
        low: Math.min(price, plan.entry), high: Math.max(price, plan.entry), facts: [entryFact, `plan.${plan.side}.${fact}`] });
    }
  }

  const detector = new SwingDetector();
  const atr = new Atr(14);
  const series: Series = { t: [], o: [], h: [], l: [], c: [], v: [], atr: [], get length() { return this.t.length; } };
  for (const bar of bars) {
    if (bar.t > verdict.asOf) break;
    series.t.push(bar.t);
    series.o.push(bar.o);
    series.h.push(bar.h);
    series.l.push(bar.l);
    series.c.push(bar.c);
    series.v.push(bar.v);
    series.atr.push(atr.next(bar) ?? Number.NaN);
    detector.next(series);
  }
  const end = detector.swings.at(-1);
  if (!end) return items;
  const start = detector.swings.findLast(swing => swing.kind !== end.kind && swing.t < end.t);
  if (!start || start.price === end.price) return items;
  const from = Math.max(start.confirmedT, end.confirmedT) + tfMs;
  const facts = [start, end].map(swing => `swing:${swing.t}:${swing.confirmedT + tfMs}`);
  items.push({ id: "fib.anchors", group: "fibonacci", kind: "path", tone: "pattern", label: "Confirmed swing anchors", facts,
    points: [start, end].map(swing => ({ t: swing.t, price: swing.price, label: swing.kind === "high" ? "Swing high" : "Swing low" })) });
  for (const ratio of [0.236, 0.382, 0.5, 0.618, 0.786]) {
    items.push({ id: `fib.${ratio}`, group: "fibonacci", kind: "line", tone: "support", label: `Fib ${ratio * 100}%`,
      price: end.price + (start.price - end.price) * ratio, from, facts });
  }
  return items;
}
