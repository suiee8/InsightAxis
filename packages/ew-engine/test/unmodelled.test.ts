import { describe, expect, it } from "vitest";
import { LOW_SCORE, enumerateCandidates, failedHardRules, unmodelledStructure, type Pivot, type Snapshot } from "../src";

const pivots = (prices: number[]): Pivot[] =>
  prices.map((price, i) => ({ kind: (i % 2 === 0 ? (prices[1]! > prices[0]! ? "low" : "high") : prices[1]! > prices[0]! ? "high" : "low") as "low" | "high", index: i * 10, t: i * 600_000, price, confirmedIndex: i * 10 + 3, confirmedT: i * 600_000 + 180_000 }));

function snapshotOf(prices: number[]): Snapshot {
  const p = pivots(prices);
  return { degree: "intermediate", index: 100, t: 0, pivots: p, candidates: enumerateCandidates("intermediate", p) };
}
const codes = (s: Snapshot): string[] => unmodelledStructure(s).reasons.map((r) => r.code);

describe("which hard rule a labeling breaks", () => {
  it("names exactly the rules that fail", () => {
    expect(failedHardRules([100, 110, 104, 125, 116, 130])).toEqual([]);
    expect(failedHardRules([100, 110, 104, 120, 108, 130])).toEqual(["H3"]);
    expect(failedHardRules([100, 120, 110, 125, 121, 140])).toEqual(["H4"]);
  });
});

describe("structures the engine does not model", () => {
  it("a clean five-wave count raises no flag", () => {
    // 100 110 104 125 116 130: relative score 0.81 (rules.test.ts), every hard rule holds, legs do not shrink.
    const s = snapshotOf([100, 110, 104, 125, 116, 130]);
    expect(s.candidates[0]?.score).toBeGreaterThan(LOW_SCORE);
    expect(unmodelledStructure(s)).toEqual({ possible: false, reasons: [] });
  });

  it("no snapshot, or no labeling that passes the hard rules", () => {
    expect(unmodelledStructure(null).reasons.map((r) => r.code)).toEqual(["no-candidate"]);
    const none: Snapshot = { degree: "major", index: 1, t: 0, pivots: pivots([100, 110]), candidates: [] };
    expect(codes(none)).toEqual(["no-candidate"]);
  });

  it("a weak best count is flagged with its relative score", () => {
    // Impulse 100 110 109 150 140 160: wave 2 retraces 10%, wave 3 is 4.1 times wave 1: valid but a poor fit.
    const s = snapshotOf([100, 110, 109, 150, 140, 160]);
    const best = s.candidates[0]!;
    expect(best.score).toBeLessThan(LOW_SCORE);
    const r = unmodelledStructure(s).reasons.find((x) => x.code === "low-score");
    expect(r?.text).toContain(`relative score of ${best.score.toFixed(2)}`);
  });

  it("a five-wave shape that breaks only the wave 4 overlap rule is a possible diagonal", () => {
    // 100 110 105 118 108 120: waves 1, 3, 5 = 10, 13, 12; wave 4 ends at 108, inside wave 1's territory (below 110).
    expect(failedHardRules([100, 110, 105, 118, 108, 120])).toEqual(["H3"]);
    expect(codes(snapshotOf([100, 110, 105, 118, 108, 120]))).toContain("diagonal");
  });

  it("an overlap together with another breach is not called a diagonal", () => {
    expect(codes(snapshotOf([100, 110, 98, 118, 108, 120]))).not.toContain("diagonal"); // wave 2 also breaks the start of wave 1
  });

  it("four shrinking swings are a possible triangle", () => {
    // legs 20, 15, 10, 6: strictly shrinking, the last is 30% of the first.
    expect(codes(snapshotOf([100, 120, 105, 115, 109]))).toContain("triangle");
    // legs 20, 15, 16, 6: not monotone.
    expect(codes(snapshotOf([100, 120, 105, 121, 115]))).not.toContain("triangle");
  });

  it("two overlapping finished corrections in a row are a possible complex correction", () => {
    // A-B-C down 120 100 112 92 (zigzag), then 106 96 102 88 (zigzag again), ranges 92-120 and 88-106 overlap.
    expect(codes(snapshotOf([120, 100, 112, 92, 106, 96, 102, 88]))).toContain("complex-correction");
    // The second one is far below the first: no overlap.
    expect(codes(snapshotOf([120, 100, 112, 92, 86, 80, 84, 70]))).not.toContain("complex-correction");
  });

  it("the verdict can list several reasons at once", () => {
    const s = snapshotOf([120, 100, 112, 92, 106, 96, 102, 88]);
    expect(unmodelledStructure(s).possible).toBe(true);
  });
});
