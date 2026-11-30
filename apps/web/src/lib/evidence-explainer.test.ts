import { describe, expect, it } from "vitest";
import { replayExplanation } from "./evidence-explainer";
import { calculateRisk } from "./reference-tools";

describe("deterministic reference text and estimates", () => {
  it("uses only recorded inputs and does not turn missing information into zeros", () => {
    expect(replayExplanation()).toBe("Waiting for the saved replay summary.");
    expect(replayExplanation({ n: 29, net_mean_r: 1 })).toBe("29 of 30 resolved trades.");
    expect(replayExplanation({ n: 30, net_mean_r: 1 })).toBe("Gross, cost and net values are not recorded for this scope.");
    expect(replayExplanation({ n: 11720, gross_mean_r: 0.1, cost_mean_r: 0.2, net_mean_r: -0.1, net_mean_ci: [-0.2, 0] },
      { assets: 12, positive_assets: 0 })).toBe(
      "11,720 resolved trades. The mean was 0.100 R gross, with 0.200 R cost per trade and -0.100 R net (95% interval -0.200 R to 0.000 R). At this timeframe, 0 of 12 assets had a positive replay scope.",
    );
  });

  it("sizes against after-cost stop loss and derives cost-sensitive breakeven", () => {
    const model = { fee_bps: 10, slippage_bps: 2, default_pct: 0.5, maximum_pct: 1, fingerprint: "fixture" };
    const input = { equity: 10000, percent: 0.5, entry: 100, stop: 98, target: 104 };
    const result = calculateRisk(input, model)!;
    expect(result.units * 2 * result.cases[0].loss).toBeCloseTo(50);
    expect(result.cases[2].targetCost).toBeCloseTo(3 * result.cases[0].targetCost);
    expect(result.cases[2].breakeven!).toBeGreaterThan(result.cases[0].breakeven!);
    expect(calculateRisk({ ...input, percent: 1.1 }, model)).toBeNull();
    expect(calculateRisk({ ...input, target: 100.01 }, model)?.cases[0].breakeven).toBeNull();
  });
});
