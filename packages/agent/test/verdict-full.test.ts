import { describe, expect, it } from "vitest";
import type { Bar } from "@insightaxis/indicators";
import { analyze, biasLabelOf, confidenceOf, positionSize, prepare, timeframeLean, validate, type Verdict } from "../src";
import { binanceSpot, input, MIN, MockLlm, series } from "./helpers";

const HOUR = 60 * MIN;
const retime = (bars: Bar[], ms: number): Bar[] => bars.map((b, i) => ({ ...b, t: i * ms }));
const mtfSet = (seed: number, drift = 0.02) => [
  { timeframe: "1d", bars: retime(series(220, seed + 1, { drift }), 24 * HOUR) },
  { timeframe: "4h", bars: retime(series(220, seed + 2, { drift }), 4 * HOUR) },
  { timeframe: "1h", bars: retime(series(220, seed + 3, { drift }), HOUR) },
  { timeframe: "15m", bars: retime(series(220, seed + 4, { drift }), 15 * MIN) },
];
const NAMES = /ATR 14|RSI 14|HMA 21|MACD 12 26 9|ADX 14|Supertrend 10 3|Bollinger 20 2/g;
const allText = (v: Verdict): string[] => [v.summary, ...v.reasons, ...v.risks, ...v.changeMind, ...v.scenarios.flatMap((s) => [s.text, s.invalidation]), ...v.confidenceFactors.map((f) => f.text)];

describe("per-timeframe table", () => {
  it("has the four rows, highest first, marks the chart timeframe, and adds evidence only from higher timeframes", async () => {
    const v = await analyze(input({ timeframe: "1h", tfMs: HOUR, bars: retime(series(400, 7, { bv: true }), HOUR), mtf: mtfSet(3) }));
    expect(v.timeframes.map((r) => r.timeframe)).toEqual(["1d", "4h", "1h", "15m"]);
    expect(v.timeframes.filter((r) => r.chart).map((r) => r.timeframe)).toEqual(["1h"]);
    const { packet } = await prepare(input({ timeframe: "1h", tfMs: HOUR, bars: retime(series(400, 7, { bv: true }), HOUR), mtf: mtfSet(3) }));
    const ids = packet.signals.filter((s) => s.id.startsWith("mtf.")).map((s) => s.id.split(".")[1]);
    expect(ids.every((tf) => tf === "1d" || tf === "4h")).toBe(true);
    for (const r of v.timeframes) if (r.bias !== "unavailable") expect(packet.facts.some((f) => f.id === `mtf.${r.timeframe}.bias` && f.value === r.bias)).toBe(true);
  });

  it("a timeframe with too few bars says so instead of guessing, and all-missing higher timeframes are listed as unavailable", async () => {
    const short = [{ timeframe: "1d", bars: series(30, 1) }, { timeframe: "4h", bars: series(20, 2) }];
    const v = await analyze(input({ timeframe: "1h", tfMs: HOUR, bars: retime(series(400, 7, { bv: true }), HOUR), mtf: short }));
    expect(v.timeframes.find((r) => r.timeframe === "1d")).toMatchObject({ bias: "unavailable", reason: "only 30 closed bars" });
    expect(v.timeframes.find((r) => r.timeframe === "15m")).toMatchObject({ bias: "unavailable", reason: "not loaded" });
    expect(v.unavailable.map((u) => u.id)).toContain("higher_timeframe");
  });

  it("leans the way a clear trend goes", () => {
    const up = series(300, 5, { drift: 0.6, vol: 0.2 });
    const down = series(300, 5, { drift: -0.6, vol: 0.2, start: 400 });
    expect(timeframeLean(up).balance).toBeGreaterThanOrEqual(0.25);
    expect(timeframeLean(down).balance).toBeLessThanOrEqual(-0.25);
  });
});

describe("confidence 0-100", () => {
  it("is a relative weight from the evidence, capped below high by an unmodelled structure or an opposing higher timeframe", async () => {
    const { packet } = await prepare(input());
    const strong = { ...packet, evidence: { bull: 6, bear: 0.5, balance: 0.85, count: 8 }, flags: { ...packet.flags, unmodelledStructurePossible: false }, signals: [] };
    expect(confidenceOf(strong, "long")).toMatchObject({ score: 85, level: "high", caps: [] });
    expect(confidenceOf(strong, "long", true)).toMatchObject({
      score: 64, level: "medium", caps: ["capped below high: higher-timeframe evidence is unavailable"],
    });
    expect(confidenceOf({ ...strong, flags: { ...strong.flags, unmodelledStructurePossible: true } }, "long")).toMatchObject({ score: 64, level: "medium" });
    const htf = { ...strong, signals: [{ id: "mtf.1d.down", dir: "bear" as const, weight: 1, text: "x", facts: [] }] };
    expect(confidenceOf(htf, "long").score).toBe(64);
    expect(confidenceOf({ ...strong, evidence: { ...strong.evidence, count: 4 } }, "long").score).toBe(43); // half the signals: half the range
    expect(confidenceOf(strong, "neutral").level).toBe("low");
  });

  it("the verdict carries the score, its label and the top three factors on the verdict's side", async () => {
    for (let s = 1; s <= 6; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      expect(v.confidenceScore).toBeGreaterThanOrEqual(0);
      expect(v.confidenceScore).toBeLessThanOrEqual(100);
      expect(v.confidenceFactors.length).toBeLessThanOrEqual(3);
      if (v.bias === "long") expect(v.confidenceFactors.every((f) => f.dir === "bull")).toBe(true);
      if (v.bias === "short") expect(v.confidenceFactors.every((f) => f.dir === "bear")).toBe(true);
    }
  });
});

describe("scenarios", () => {
  it("primary and alternate weights are the packet's weight facts, sum to 100 and are labelled uncalibrated", async () => {
    for (let s = 1; s <= 8; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      const [p, a] = v.scenarios;
      expect(p?.role).toBe("primary");
      expect(a?.role).toBe("alternate");
      expect((p?.weight ?? 0) + (a?.weight ?? 0)).toBe(100);
      expect(v.scenarios.every((x) => x.weightLabel === "relative weight, uncalibrated")).toBe(true);
      const w = (side: string) => v.facts.find((f) => f.id === `scenario.${side}.weight`)?.value;
      expect(p?.weight).toBe(w(p?.side ?? ""));
      if (v.bias === "long" || v.bias === "short") expect(p?.side).toBe(v.bias);
    }
  });
});

describe("plan", () => {
  it("has three targets beyond the entry, an entry zone between stop and entry, and every number is a fact", async () => {
    let seen = 0;
    for (let s = 1; s <= 12; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      if (!v.plan) continue;
      seen++;
      const { side, entry, stop, entryZone, targets } = v.plan;
      const long = side === "long";
      expect(targets).toHaveLength(3);
      expect(targets.every((t) => (long ? t > entry : t < entry))).toBe(true);
      const [lo, hi] = entryZone;
      expect(lo).toBeLessThanOrEqual(hi);
      expect(long ? hi === entry && lo > stop : lo === entry && hi < stop).toBe(true);
      const values = new Set(v.facts.map((f) => f.value));
      for (const x of [entry, stop, lo, hi, ...targets]) expect(values.has(x)).toBe(true);
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe("what would change my mind", () => {
  it("the engine's list passes the validator and names the stop when there is a plan", async () => {
    for (let s = 1; s <= 8; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      expect(v.changeMind.length).toBeGreaterThan(0);
      if (v.plan) expect(v.changeMind[0]).toMatch(/^A close beyond the stop at /);
    }
  });

  it("a model's list goes through the same validator", async () => {
    const { packet } = await prepare(input());
    const flagged = packet.flags.unmodelledStructurePossible;
    const base = { bias: "neutral", plan_id: null, summary: `Price is [[price.last]].${flagged ? " The structure may be a diagonal the engine does not model." : ""}`, reasons: [], risks: [], acknowledges_unmodelled_structure: flagged };
    expect(validate({ ...base, change_my_mind: ["A close above [[lvl.res1]]."] }, packet).issues).toEqual([]);
    expect(validate({ ...base, change_my_mind: ["A close above 61000."] }, packet).issues.map((i) => i.code)).toContain("bare_number");
    expect(validate({ ...base, change_my_mind: ["A good chance of a reversal."] }, packet).issues.map((i) => i.code)).toContain("probability_word");
    expect(validate({ ...base, change_my_mind: "no" }, packet).issues.map((i) => i.code)).toContain("change_my_mind");
  });

  it("a model's own list is used, rendered", async () => {
    const llm = new MockLlm([JSON.stringify({ bias: "neutral", plan_id: null, summary: "Price is [[price.last]]. The structure may be a diagonal that the engine does not model.", reasons: [], risks: [], change_my_mind: ["A close above [[lvl.res1]]."], acknowledges_unmodelled_structure: true })]);
    const v = await analyze(input({ llm }));
    expect(v.source).toBe("model");
    expect(v.changeMind).toHaveLength(1);
    expect(v.changeMind[0]).toMatch(/^A close above \d/);
  });
});

describe("Elliott Wave summary", () => {
  it("lists primary and, where one exists, the alternate count with a relative score and invalidation", async () => {
    let alts = 0;
    for (let s = 1; s <= 10; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      for (const e of v.ew) {
        if (e.primary) {
          expect(e.primary.score).toMatch(/^relative score \d\.\d\d$/);
          expect(e.primary.invalidation).toMatch(/^close (above|below) \d/);
        }
        if (e.alternate) {
          alts++;
          expect(e.alternate.score).toMatch(/^relative score/);
        }
      }
    }
    expect(alts).toBeGreaterThan(0);
  });
});

describe("chart overlay spec", () => {
  it("every price drawn is the value of a fact it names", async () => {
    let items = 0;
    for (let s = 1; s <= 8; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }), mtf: mtfSet(s) }));
      const byId = new Map(v.facts.map((f) => [f.id, f.value]));
      for (const it of v.overlay) {
        items++;
        const vals = it.facts.map((f) => byId.get(f));
        expect(vals.every((x) => typeof x === "number"), it.id).toBe(true);
        if (it.kind === "line") expect(vals).toContain(it.price);
        if (it.kind === "zone") expect([it.low, it.high].sort()).toEqual([...vals].map(Number).sort());
        if (it.kind === "path") expect(it.points?.map((p) => p.price)).toEqual(vals);
      }
      if (v.plan) expect(v.overlay.filter((o) => o.group === "plan").map((o) => o.id)).toEqual(expect.arrayContaining(["plan.entry_zone", "plan.stop", "plan.t1", "plan.t2", "plan.t3"]));
    }
    expect(items).toBeGreaterThan(20);
  });
});

describe("bias label and Strong gate", () => {
  it("Strong only with high confidence and an open gate", () => {
    expect(biasLabelOf("long", "high", true)).toBe("Strong Long");
    expect(biasLabelOf("short", "high", true)).toBe("Strong Short");
    expect(biasLabelOf("long", "high", false)).toBe("Long");
    expect(biasLabelOf("long", "medium", true)).toBe("Long");
    expect(biasLabelOf("no_trade", "high", true)).toBe("No Trade");
    expect(biasLabelOf("neutral", "low", true)).toBe("Neutral");
  });

  it("the verdict copies the gate it was given and never says Strong without it", async () => {
    for (let s = 1; s <= 10; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      expect(v.biasLabel.startsWith("Strong")).toBe(false);
      expect(v.strongGate).toBeNull();
    }
    const open = await analyze(input({ strongGate: { open: true, reason: "test" } }));
    expect(open.strongGate).toEqual({ open: true, reason: "test" });
    expect(open.biasLabel.startsWith("Strong")).toBe(open.confidence === "high" && (open.bias === "long" || open.bias === "short"));
  });
});

describe("position size (risk calculator)", () => {
  it("risks exactly the chosen share of the account at the stop", () => {
    const p = positionSize({ account: 10_000, riskPct: 1, entry: 100, stop: 95 });
    expect(p).toEqual({ riskAmount: 100, units: 20, notional: 2000, leverage: 0.2 });
    expect(positionSize({ account: 10_000, riskPct: 2, entry: 50, stop: 55 })?.units).toBeCloseTo(40, 12);
  });
  it("refuses nonsense", () => {
    for (const bad of [{ account: 0, riskPct: 1, entry: 100, stop: 95 }, { account: 1e4, riskPct: 0, entry: 100, stop: 95 }, { account: 1e4, riskPct: 150, entry: 100, stop: 95 }, { account: 1e4, riskPct: 1, entry: 100, stop: 100 }, { account: Number.NaN, riskPct: 1, entry: 100, stop: 95 }]) {
      expect(positionSize(bad)).toBeNull();
    }
  });
});

describe("honesty of every new text field", () => {
  it("no probability words, and every number is a fact or part of an indicator name", async () => {
    let checked = 0;
    for (let s = 1; s <= 10; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }), mtf: mtfSet(s) }));
      const shown = v.facts.map((f) => f.display);
      for (const t of allText(v)) {
        expect(t).not.toMatch(/probab|odds|chance/i);
        for (const m of t.replace(NAMES, " ").replace(/\b\d{1,2}(m|h|d)\b/g, " ").matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
          checked++;
          expect(shown.some((d) => d.includes(m[0])), `seed ${s}: "${m[0]}" in "${t}"`).toBe(true);
        }
      }
    }
    expect(checked).toBeGreaterThan(60);
  });
});

void binanceSpot;
