import { describe, expect, it } from "vitest";
import { evaluateCorrection, evaluateImpulse, trapezoid } from "../src";

const rule = (ev: { rules: { id: string; pass: boolean; value: number; score: number }[] }, id: string) => {
  const r = ev.rules.find((x) => x.id === id);
  if (!r) throw new Error(`no rule ${id}`);
  return r;
};

describe("trapezoid membership", () => {
  it("is 0 outside, ramps up to 1, stays 1, ramps down", () => {
    expect([0.1, 0.236, 0.368, 0.5, 0.55, 0.618, 0.752, 0.886, 1].map((x) => trapezoid(x, 0.236, 0.5, 0.618, 0.886))).toEqual([
      0,
      0,
      (0.368 - 0.236) / (0.5 - 0.236),
      1,
      1,
      1,
      (0.886 - 0.752) / (0.886 - 0.618),
      0,
      0,
    ]);
    expect(trapezoid(Number.NaN, 0, 1, 2, 3)).toBe(0);
  });
});

// Worked by hand. Up impulse 100 -> 110 -> 104 -> 125 -> 116 -> 130:
//   wave 1 = 10, wave 2 retraces 6/10 = 0.6, wave 3 = 21 (2.1 x wave 1), wave 4 retraces 9/21 = 0.428571 of wave 3,
//   wave 5 = 14 (1.4 x wave 1). Hard rules: 104 > 100, 125 > 110, 116 > 110, wave 3 (21) is the longest, wave 5 goes up.
describe("impulse: a clean five-wave count", () => {
  const p = [100, 110, 104, 125, 116, 130];
  const ev = evaluateImpulse(p);

  it("passes every hard rule and reports the numbers it used", () => {
    expect(ev?.valid).toBe(true);
    expect(ev?.status).toBe("complete");
    expect(ev?.waves).toBe("1-2-3-4-5");
    expect(rule(ev!, "H1").value).toBeCloseTo(0.6, 12);
    expect(rule(ev!, "H2").value).toBeCloseTo(2.1, 12);
    expect(rule(ev!, "H3").value).toBe(6); // wave 4 low 116 is 6 above the end of wave 1
    expect(rule(ev!, "H4").value).toBeCloseTo(21 / 10, 12); // wave 3 / the shorter of waves 1 and 5
  });

  it("scores the guidelines as the weighted mean of their memberships", () => {
    // G2 0.6 in [0.5, 0.618]            -> 1       weight 1
    // G3 2.1 in [1.618, 2.618]          -> 1       weight 1.5
    // G4 0.428571 in (0.382, 0.5)       -> (0.5 - 0.428571) / 0.118 = 0.605042   weight 1
    // G5 1.4 in (1.0, 1.618)            -> (1.618 - 1.4) / 0.618 = 0.352751      weight 1
    // GA |0.6 - 0.428571| / 0.3         -> 0.571429  weight 0.5
    // GL wave 3 is the longest          -> 1       weight 1
    // GT wave 5 beyond wave 3 (130 > 125) -> 1     weight 0.75      total weight 6.75
    const r4 = 9 / 21;
    const g4 = (0.5 - r4) / 0.118;
    const g5 = (1.618 - 1.4) / 0.618;
    const ga = Math.abs(0.6 - r4) / 0.3;
    const expected = (1 + 1.5 + g4 + g5 + 0.5 * ga + 1 + 0.75) / 6.75;
    expect(ev?.score).toBeCloseTo(expected, 12);
    expect(rule(ev!, "G4").score).toBeCloseTo(g4, 12);
    expect(rule(ev!, "G5").score).toBeCloseTo(g5, 12);
    expect(ev?.score).toBeCloseTo(0.8139, 3);
  });

  it("invalidates on a close above the end of wave 5 and lists the correction levels", () => {
    expect(ev?.invalidation).toMatchObject({ price: 130, side: "above" });
    expect(ev?.targets.map((t) => [t.ratio, t.price])).toEqual([
      [0.382, 130 - 30 * 0.382],
      [0.5, 115],
      [0.618, 130 - 30 * 0.618],
    ]);
  });

  it("a down impulse (prices 200 - x) gets exactly the same verdict, score and numbers", () => {
    const m = evaluateImpulse(p.map((x) => 200 - x));
    expect(m?.valid).toBe(true);
    expect(m?.score).toBeCloseTo(ev?.score as number, 12);
    expect(m?.rules.map((r) => r.value)).toEqual(ev?.rules.map((r) => r.value));
    expect(m?.invalidation).toMatchObject({ price: 70, side: "below" });
  });
});

describe("impulse: each hard rule rejects its own breach", () => {
  const failed = (p: number[]): string[] => (evaluateImpulse(p)?.rules ?? []).filter((r) => r.kind === "hard" && !r.pass).map((r) => r.id);

  it("H1: wave 2 goes beyond the start of wave 1", () => {
    expect(failed([100, 110, 98, 125, 116, 130])).toContain("H1");
  });
  it("H2: wave 3 does not pass the end of wave 1", () => {
    expect(failed([100, 110, 104, 108, 105, 112])).toContain("H2");
  });
  it("H3: wave 4 overlaps wave 1", () => {
    expect(failed([100, 110, 104, 120, 108, 130])).toEqual(["H3"]);
  });
  it("H4: wave 3 is the shortest of 1, 3 and 5", () => {
    // waves: 1 = 20, 3 = 15, 5 = 19; 110 > 100, 125 > 120, 121 > 120 hold
    expect(failed([100, 120, 110, 125, 121, 140])).toEqual(["H4"]);
  });
  it("H4 is fine when wave 3 is shorter than only one of the others", () => {
    // waves: 1 = 20, 3 = 22, 5 = 30
    expect(failed([100, 120, 108, 130, 125, 155])).toEqual([]);
  });
  it("a truncated wave 5 (ends below wave 3) is allowed, but scores lower", () => {
    const ok = evaluateImpulse([100, 120, 108, 140, 125, 138]);
    expect(ok?.valid).toBe(true);
    expect(rule(ok!, "GT")).toMatchObject({ pass: false, score: 0.2 });
  });
});

describe("impulse: partial counts", () => {
  it("waves 1-2-3 known (wave 4 expected): only the guidelines that apply, discounted for thin evidence", () => {
    const ev = evaluateImpulse([100, 110, 104, 125]);
    expect(ev?.status).toBe("developing");
    expect(ev?.waves).toBe("1-2-3");
    expect(ev?.rules.filter((r) => r.kind === "guideline").map((r) => r.id)).toEqual(["G2", "G3"]);
    // (1 x 1 + 1.5 x 1) / max(2.5, 4) = 0.625
    expect(ev?.score).toBeCloseTo(0.625, 12);
    expect(ev?.invalidation).toMatchObject({ price: 110, side: "below" });
    expect(ev?.targets.map((t) => t.price)).toEqual([125 - 21 * 0.236, 125 - 21 * 0.382, 125 - 21 * 0.5]);
  });

  it("waves 1-2-3-4 known (wave 5 expected)", () => {
    const ev = evaluateImpulse([100, 110, 104, 125, 116]);
    expect(ev?.waves).toBe("1-2-3-4");
    // (1 + 1.5 + g4 + 0.5 x ga) / max(4, 4)
    const r4 = 9 / 21;
    expect(ev?.score).toBeCloseTo((1 + 1.5 + (0.5 - r4) / 0.118 + 0.5 * (Math.abs(0.6 - r4) / 0.3)) / 4, 12);
    expect(ev?.targets.map((t) => t.price)).toEqual([116 + 10 * 0.618, 126, 116 + 10 * 1.618]);
  });

  it("rejects fewer than 4 or more than 6 points", () => {
    expect(evaluateImpulse([1, 2, 1.5])).toBeNull();
    expect(evaluateImpulse([1, 2, 1.5, 3, 2, 4, 3])).toBeNull();
  });
});

describe("corrections: zigzag and flat", () => {
  it("zigzag 120 -> 100 -> 112 -> 92: B retraces 60% of A and C equals A", () => {
    const e = evaluateCorrection([120, 100, 112, 92]);
    expect(e?.zigzag.valid).toBe(true);
    expect(e?.flat.valid).toBe(false); // B retraced only 60%: not a flat
    expect(rule(e!.zigzag, "Z1").value).toBeCloseTo(0.6, 12);
    expect(rule(e!.zigzag, "Z2").value).toBe(8); // C ends 8 beyond the end of A
    expect(e?.zigzag.score).toBeCloseTo((1 + 1.5) / 4, 12); // both guidelines at 1, weight 2.5, discounted to 4
    expect(e?.zigzag.invalidation).toMatchObject({ price: 92, side: "below" });
  });

  it("flat 120 -> 100 -> 119 -> 99: B retraces 95%, C ends beyond A", () => {
    const e = evaluateCorrection([120, 100, 119, 99]);
    expect(e?.flat.valid).toBe(true);
    expect(rule(e!.flat, "F1").value).toBeCloseTo(0.95, 12);
    expect(e?.zigzag.valid).toBe(true); // a 95% B is also a valid zigzag B; both labelings are offered
  });

  it("expanded flat 120 -> 100 -> 124 -> 98: B retraces 120%, which no zigzag allows", () => {
    const e = evaluateCorrection([120, 100, 124, 98]);
    expect(e?.flat.valid).toBe(true);
    expect(e?.zigzag.valid).toBe(false);
  });

  it("a C that stops 60% of A short of the end of A fails the flat", () => {
    const e = evaluateCorrection([120, 100, 119, 108]);
    expect(e?.flat.valid).toBe(false);
  });

  it("A-B only: C targets are 0.618, 1.0 and 1.618 of A below B; B beyond the start of A invalidates", () => {
    const e = evaluateCorrection([120, 100, 112]);
    expect(e?.zigzag.status).toBe("developing");
    expect(e?.zigzag.targets.map((t) => t.price)).toEqual([112 - 20 * 0.618, 92, 112 - 20 * 1.618]);
    expect(e?.zigzag.invalidation).toMatchObject({ price: 120, side: "above" });
  });

  it("an upward A gives the mirrored verdict", () => {
    const a = evaluateCorrection([120, 100, 112, 92]);
    const m = evaluateCorrection([80, 100, 88, 108]);
    expect(m?.zigzag.valid).toBe(true);
    expect(m?.zigzag.score).toBeCloseTo(a?.zigzag.score as number, 12);
    expect(m?.zigzag.invalidation).toMatchObject({ price: 108, side: "above" });
  });
});
