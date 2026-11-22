import type { Invalidation, RuleResult, Target } from "./types";

/** 0 below a, rising to 1 at b, 1 up to c, falling to 0 at d, 0 above d. */
export function trapezoid(x: number, a: number, b: number, c: number, d: number): number {
  if (!Number.isFinite(x) || x <= a || x >= d) return 0;
  if (x < b) return (x - a) / (b - a);
  if (x <= c) return 1;
  return (d - x) / (d - c);
}

/** Weights of the impulse guidelines. */
export const W = { retrace2: 1, wave3: 1.5, retrace4: 1, wave5: 1, alternation: 0.5, longest3: 1, noTruncation: 0.75 } as const;
/** A candidate with less guideline evidence than this many weight units is discounted in proportion. */
export const EVIDENCE_REF = 4;

export interface Evaluation {
  /** False when any hard rule fails; `rules` then still lists what was checked, for diagnostics. */
  valid: boolean;
  rules: RuleResult[];
  score: number;
  invalidation: Invalidation;
  targets: Target[];
  status: "complete" | "developing";
  waves: string;
}

const hard = (id: string, label: string, pass: boolean, value: number): RuleResult => ({ id, label, kind: "hard", pass, value, score: pass ? 1 : 0, weight: 0 });
const guide = (id: string, label: string, value: number, score: number, weight: number): RuleResult => ({ id, label, kind: "guideline", pass: score >= 0.5, value, score, weight });

function scoreOf(rules: readonly RuleResult[]): number {
  let sw = 0;
  let sws = 0;
  for (const r of rules) {
    if (r.kind !== "guideline") continue;
    sw += r.weight;
    sws += r.weight * r.score;
  }
  return sw === 0 ? 0 : sws / Math.max(sw, EVIDENCE_REF);
}

/**
 * Impulse (five-wave motive, no diagonals) from 4 to 6 pivot prices p0..p5, where p0 is the start of wave 1.
 * The direction is taken from p0 -> p1. Rules are written for an up move and applied to prices multiplied by -1 for a
 * down move, so both directions are judged identically.
 *
 * Hard rules (a labeling that breaks one is rejected):
 *   H1  wave 2 never goes beyond the start of wave 1
 *   H2  wave 3 ends beyond the end of wave 1
 *   H3  wave 4 does not enter the price territory of wave 1
 *   H4  wave 3 is not the shortest of waves 1, 3 and 5
 *   H5  wave 5 moves in the trend direction
 * Guidelines (score 0..1 each; the candidate's score is their weighted mean):
 *   wave 2 retraces 50-61.8% (acceptable 23.6-88.6%), wave 3 is 1.618-2.618 times wave 1 (acceptable 1-4.236),
 *   wave 4 retraces 23.6-38.2% of wave 3 (acceptable 14.6-50%), wave 5 is 0.618-1.0 times wave 1 (acceptable 0.382-1.618),
 *   waves 2 and 4 differ in depth (alternation), wave 3 is the longest, wave 5 goes beyond the end of wave 3.
 */
export function evaluateImpulse(p: readonly number[]): Evaluation | null {
  const n = p.length;
  if (n < 4 || n > 6) return null;
  const s = (p[1] as number) > (p[0] as number) ? 1 : -1;
  const q = p.map((x) => s * x);
  const q0 = q[0] as number;
  const q1 = q[1] as number;
  const q2 = q[2] as number;
  const q3 = q[3] as number;
  const q4 = q[4];
  const q5 = q[5];
  const L1 = q1 - q0;
  const L3 = q3 - q2;
  const rules: RuleResult[] = [];
  const r2 = (q1 - q2) / L1;
  rules.push(hard("H1", "Wave 2 stays above the start of wave 1", q2 > q0, r2));
  rules.push(hard("H2", "Wave 3 ends beyond the end of wave 1", q3 > q1, L3 / L1));
  rules.push(guide("G2", "Wave 2 retraces 50-61.8% of wave 1", r2, trapezoid(r2, 0.236, 0.5, 0.618, 0.886), W.retrace2));
  rules.push(guide("G3", "Wave 3 is 1.618-2.618 times wave 1", L3 / L1, trapezoid(L3 / L1, 1, 1.618, 2.618, 4.236), W.wave3));
  let r4 = Number.NaN;
  if (q4 !== undefined) {
    r4 = (q3 - q4) / L3;
    rules.push(hard("H3", "Wave 4 does not overlap wave 1", q4 > q1, q4 - q1));
    rules.push(guide("G4", "Wave 4 retraces 23.6-38.2% of wave 3", r4, trapezoid(r4, 0.146, 0.236, 0.382, 0.5), W.retrace4));
    rules.push(guide("GA", "Waves 2 and 4 differ in depth (alternation)", Math.abs(r2 - r4), Math.min(1, Math.abs(r2 - r4) / 0.3), W.alternation));
  }
  if (q5 !== undefined && q4 !== undefined) {
    const L5 = q5 - q4;
    rules.push(hard("H4", "Wave 3 is not the shortest of waves 1, 3 and 5", !(L3 < L1 && L3 < L5), L3 / Math.min(L1, L5)));
    rules.push(hard("H5", "Wave 5 moves with the trend", L5 > 0, L5));
    rules.push(guide("G5", "Wave 5 is 0.618-1.0 times wave 1", L5 / L1, trapezoid(L5 / L1, 0.382, 0.618, 1, 1.618), W.wave5));
    rules.push(guide("GL", "Wave 3 is the longest", L3 / Math.max(L1, L5), L3 >= L1 && L3 >= L5 ? 1 : 0.3, W.longest3));
    rules.push(guide("GT", "Wave 5 goes beyond the end of wave 3 (no truncation)", q5 - q3, q5 > q3 ? 1 : 0.2, W.noTruncation));
  }
  const valid = rules.every((r) => r.kind !== "hard" || r.pass);
  const back = (x: number): number => s * x; // from the up frame to real prices
  const waves = ["1-2-3", "1-2-3-4", "1-2-3-4-5"][n - 4] as string;
  let invalidation: Invalidation;
  let targets: Target[];
  if (n === 4) {
    invalidation = { price: back(q1), side: s === 1 ? "below" : "above", reason: "Wave 4 may not overlap wave 1" };
    targets = [0.236, 0.382, 0.5].map((r) => ({ label: `Wave 4 at ${r} of wave 3`, price: back(q3 - L3 * r), ratio: r }));
  } else if (n === 5) {
    invalidation = { price: back(q1), side: s === 1 ? "below" : "above", reason: "Wave 4 may not overlap wave 1" };
    targets = [0.618, 1, 1.618].map((r) => ({ label: `Wave 5 at ${r} times wave 1`, price: back((q4 as number) + L1 * r), ratio: r }));
  } else {
    invalidation = { price: back(q5 as number), side: s === 1 ? "above" : "below", reason: "Price went past the end of wave 5: the impulse is not finished" };
    const total = (q5 as number) - q0;
    targets = [0.382, 0.5, 0.618].map((r) => ({ label: `Correction at ${r} of the impulse`, price: back((q5 as number) - total * r), ratio: r }));
  }
  return { valid, rules, score: scoreOf(rules), invalidation, targets, status: n === 6 ? "complete" : "developing", waves };
}

/**
 * Correction from 3 or 4 pivot prices: p0 = start of A, p1 = end of A, p2 = end of B, p3 = end of C. The direction is
 * taken from p0 -> p1 (A runs against the larger trend). Returns up to two evaluations, a zigzag and a flat.
 *
 * Zigzag hard rules: B retraces less than 100% of A; (with C) C ends beyond the end of A.
 * Flat hard rules: B retraces 90% to 138.2% of A; (with C) C ends within 10% of A's length of the end of A, or beyond it.
 * Guidelines: zigzag B retraces 38.2-78.6%, C is 0.618-1.618 times A. Flat B retraces 90-123.6%, C is 1.0-1.618 times A.
 */
export function evaluateCorrection(p: readonly number[]): { zigzag: Evaluation; flat: Evaluation } | null {
  const n = p.length;
  if (n < 3 || n > 4) return null;
  const s = (p[1] as number) < (p[0] as number) ? 1 : -1; // work in a frame where A goes down
  const q = p.map((x) => s * x);
  const q0 = q[0] as number;
  const q1 = q[1] as number;
  const q2 = q[2] as number;
  const q3 = q[3];
  const A = q0 - q1;
  const retrace = (q2 - q1) / A;
  const back = (x: number): number => s * x;
  const status = n === 4 ? "complete" : "developing";
  const waves = n === 4 ? "A-B-C" : "A-B";
  const C = q3 !== undefined ? q2 - q3 : Number.NaN;

  const common = (kind: "zigzag" | "flat"): Evaluation => {
    const rules: RuleResult[] = [];
    if (kind === "zigzag") {
      rules.push(hard("Z1", "B retraces less than 100% of A", retrace < 1 && retrace > 0, retrace));
      rules.push(guide("ZB", "B retraces 38.2-78.6% of A", retrace, trapezoid(retrace, 0.236, 0.382, 0.786, 1), 1));
      if (q3 !== undefined) {
        rules.push(hard("Z2", "C ends beyond the end of A", q3 < q1, q1 - q3));
        rules.push(guide("ZC", "C is 0.618-1.618 times A", C / A, trapezoid(C / A, 0.382, 0.618, 1.618, 2.618), 1.5));
      }
    } else {
      rules.push(hard("F1", "B retraces 90-138.2% of A", retrace >= 0.9 && retrace <= 1.382, retrace));
      rules.push(guide("FB", "B retraces 90-123.6% of A", retrace, trapezoid(retrace, 0.8, 0.9, 1.236, 1.5), 1));
      if (q3 !== undefined) {
        rules.push(hard("F2", "C ends within 10% of A of the end of A, or beyond it", q3 <= q1 + 0.1 * A, q1 - q3));
        rules.push(guide("FC", "C is 1.0-1.618 times A", C / A, trapezoid(C / A, 0.8, 1, 1.618, 2), 1.5));
      }
    }
    const valid = rules.every((r) => r.kind !== "hard" || r.pass);
    const targets: Target[] =
      q3 === undefined ? [0.618, 1, 1.618].map((r) => ({ label: `C at ${r} times A`, price: back(q2 - A * r), ratio: r })) : [];
    const invalidation: Invalidation =
      q3 === undefined
        ? { price: back(q0), side: s === 1 ? "above" : "below", reason: "B may not go beyond the start of A" }
        : { price: back(q3), side: s === 1 ? "below" : "above", reason: "Price went past the end of C: the correction is not finished" };
    return { valid, rules, score: scoreOf(rules), invalidation, targets, status, waves };
  };
  return { zigzag: common("zigzag"), flat: common("flat") };
}
