import { expect, it } from "vitest";
import { plannerExamples, sampleRead } from "./planner-example";

it("shows a valid plan only at the earlier close of the synthetic replay", async () => {
  const [before, after] = await plannerExamples();
  expect(before).toMatchObject({
    count: 279, source: "engine", biasLabel: "Long",
    plan: { side: "long", entry: 112.08 },
  });
  expect(before!.plan!.stop.toFixed(2)).toBe("108.78");
  expect(before!.plan!.targets[0]).toBe(116.72);
  expect(after).toMatchObject({ count: 280, source: "engine", biasLabel: "No Trade", plan: null });
  expect(after!.summary).toContain("balance 0.82");
  expect(after!.summary).toContain("1.50 ATR");
  expect(after!.summary).toContain("0.84R");
  expect(after!.summary).toContain("at least 1.00R");
  expect(before!.bars).toHaveLength(48);
  expect(after!.bars).toHaveLength(48);
  expect(before!.bars.at(-1)?.c).toBe(112.08);
  expect(after!.bars.at(-1)?.c).toBe(113.84);
  expect(before!.bars.slice(1)).toEqual(after!.bars.slice(0, -1));
});

it("refuses a replay before the analyst has enough history", async () => {
  await expect(sampleRead(119)).rejects.toThrow("Need at least 120 closed bars");
});
