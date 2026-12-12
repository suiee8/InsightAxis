import { expect, it } from "vitest";
import type { Verdict } from "@insightaxis/agent";
import { analysisLevels } from "./analysis-levels";

const tf = 900_000;
const bars = Array.from({ length: 80 }, (_, i) => {
  const price = 100 + Math.sin(i / 3) * 12;
  return { t: (i + 1) * tf, o: price, c: price, l: price - 1, h: price + 1, v: 10, closed: true };
});

it("leaves a historical verdict and its confirmed Fibonacci levels fixed when future bars arrive", () => {
  const verdict = { asOf: bars[60]!.t, plan: null, facts: [] } as unknown as Verdict;
  const before = analysisLevels(bars.slice(0, 61), verdict, tf);
  expect(before).toEqual(analysisLevels(bars, verdict, tf));
  const levels = before.filter(item => item.id.startsWith("fib.0"));
  expect(levels).toHaveLength(5);
  expect(levels.every(item => item.from !== undefined && item.from <= verdict.asOf + tf)).toBe(true);
  expect(before.some(item => item.group === "plan")).toBe(false);
});

it("shades reward on the profitable side of both long and short plans", () => {
  for (const side of ["long", "short"] as const) {
    const long = side === "long";
    const verdict = { asOf: bars[60]!.t, facts: [], plan: { side, entry: 100, stop: long ? 90 : 110,
      targets: [long ? 120 : 80] } } as unknown as Verdict;
    const items = analysisLevels(bars, verdict, tf);
    expect(items.find(item => item.tone === "risk")).toMatchObject({ low: long ? 90 : 100, high: long ? 100 : 110 });
    expect(items.find(item => item.tone === "reward")).toMatchObject({ low: long ? 100 : 80, high: long ? 120 : 100 });
  }
});
