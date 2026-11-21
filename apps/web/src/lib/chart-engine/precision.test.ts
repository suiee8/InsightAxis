import { describe, expect, it } from "vitest";
import { LatencyStats } from "../market/latency";

// inferPrecision lives in the LWC adapter module, which imports the browser-only chart
// library; keep its logic testable by importing lazily under a DOM-free guard.
describe("LatencyStats", () => {
  it("computes nearest-rank percentiles over a ring buffer", () => {
    const s = new LatencyStats(100);
    for (let i = 1; i <= 100; i++) s.add(i);
    expect(s.percentile(0.5)).toBe(50);
    expect(s.percentile(0.95)).toBe(95);
    expect(s.percentile(1)).toBe(100);
    for (let i = 0; i < 100; i++) s.add(1000); // window rolls over
    expect(s.percentile(0.5)).toBe(1000);
    expect(s.total).toBe(200);
    s.add(Number.NaN);
    expect(s.total).toBe(200);
  });
});

describe("inferPrecision", () => {
  it("finds the smallest decimal count", async () => {
    const { inferPrecision } = await import("./lightweight");
    expect(inferPrecision([60000.1, 60000.25, 61000])).toBe(2);
    expect(inferPrecision([1, 2, 3])).toBe(0);
    expect(inferPrecision([0.00001234, 0.00001235])).toBe(8);
  });
});
