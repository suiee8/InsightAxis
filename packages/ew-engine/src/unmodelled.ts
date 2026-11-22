import { evaluateCorrection, evaluateImpulse } from "./rules";
import type { Pivot, Snapshot } from "./types";

/** A best count scoring below this is flagged: the fit is weak. */
export const LOW_SCORE = 0.5;

export type UnmodelledCode = "no-candidate" | "low-score" | "diagonal" | "triangle" | "complex-correction";

export interface UnmodelledReason {
  code: UnmodelledCode;
  text: string;
}

/** Which hard rules a labeling of these pivot prices breaks (empty when it is valid or cannot be judged). */
export function failedHardRules(prices: readonly number[]): string[] {
  const ev = evaluateImpulse(prices);
  return ev ? ev.rules.filter((r) => r.kind === "hard" && !r.pass).map((r) => r.id) : [];
}

const leg = (p: readonly Pivot[], i: number): number => Math.abs((p[i + 1] as Pivot).price - (p[i] as Pivot).price);

/**
 * Structures this engine does not model that the latest pivots could be. A reason does not say the structure IS
 * one of these, only that a rule-based count of it would be unreliable. The Phase 6 verdict must carry the flag.
 *
 *  - no-candidate / low-score: nothing passes every hard rule, or the best count fits the guidelines poorly.
 *  - diagonal: a five-wave shape that breaks ONLY the "wave 4 does not overlap wave 1" rule (leading or ending diagonal).
 *  - triangle: the last four legs keep shrinking, ending at no more than 60% of the first (contracting triangle).
 *  - complex-correction: two finished corrections in a row that overlap in price (double or triple three, W-X-Y).
 */
export function unmodelledStructure(snap: Snapshot | null | undefined): { possible: boolean; reasons: UnmodelledReason[] } {
  const reasons: UnmodelledReason[] = [];
  if (!snap) return { possible: true, reasons: [{ code: "no-candidate", text: "Not enough confirmed swings yet to label anything." }] };
  const best = snap.candidates[0];
  if (!best) reasons.push({ code: "no-candidate", text: "No labeling passes every hard rule." });
  else if (best.score < LOW_SCORE) reasons.push({ code: "low-score", text: `The best count has a relative score of ${best.score.toFixed(2)}, below ${LOW_SCORE}.` });

  const p = snap.pivots;
  const n = p.length;
  if (n >= 5) {
    for (const m of [6, 5]) {
      if (n < m) continue;
      const w = p.slice(n - m);
      const failed = failedHardRules(w.map((x) => x.price));
      if (failed.length === 1 && failed[0] === "H3") {
        reasons.push({ code: "diagonal", text: "The last waves look like a diagonal (wave 4 overlaps wave 1), which is not modeled." });
        break;
      }
    }
    const l = [leg(p, n - 5), leg(p, n - 4), leg(p, n - 3), leg(p, n - 2)];
    if (l[0]! > l[1]! && l[1]! > l[2]! && l[2]! > l[3]! && l[3]! <= 0.6 * l[0]!) {
      reasons.push({ code: "triangle", text: "The last four swings keep shrinking, which can be a contracting triangle, not modeled." });
    }
  }
  if (n >= 8) {
    const first = evaluateCorrection(p.slice(n - 8, n - 4).map((x) => x.price));
    const second = evaluateCorrection(p.slice(n - 4).map((x) => x.price));
    const ok = (e: ReturnType<typeof evaluateCorrection>): boolean => !!e && (e.zigzag.valid || e.flat.valid);
    if (ok(first) && ok(second)) {
      const a = p.slice(n - 8, n - 4).map((x) => x.price);
      const b = p.slice(n - 4).map((x) => x.price);
      const overlap = Math.min(Math.max(...a), Math.max(...b)) - Math.max(Math.min(...a), Math.min(...b));
      if (overlap > 0) reasons.push({ code: "complex-correction", text: "Two corrections in a row overlap, which can be a complex (double or triple) correction, not modeled." });
    }
  }
  return { possible: reasons.length > 0, reasons };
}
