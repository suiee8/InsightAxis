/** Wave degrees: how large a move has to be, in ATR, before it counts as a swing at that degree. */
export type DegreeId = "minor" | "intermediate" | "major";

export interface Degree {
  id: DegreeId;
  /** Reversal size in ATR (ATR measured on the bar that confirms the reversal). */
  atr: number;
}

export const DEFAULT_DEGREES: readonly Degree[] = [
  { id: "minor", atr: 2.5 },
  { id: "intermediate", atr: 5 },
  { id: "major", atr: 10 },
];

/** A confirmed pivot. It is known `confirmedIndex - index` bars after it happened and never changes. */
export interface Pivot {
  kind: "high" | "low";
  index: number;
  t: number;
  price: number;
  confirmedIndex: number;
  confirmedT: number;
}

export type WaveType = "impulse" | "zigzag" | "flat";

/** A labeled point of a candidate: 0..5 for an impulse, 0 A B C for a correction. */
export interface WavePoint {
  label: string;
  t: number;
  price: number;
  index: number;
}

export interface RuleResult {
  id: string;
  label: string;
  kind: "hard" | "guideline";
  /** Hard rules: did it hold. Guidelines: true when the score is at least 0.5. */
  pass: boolean;
  /** The number the rule looked at (a ratio or a price), so the check can be repeated by hand. */
  value: number;
  /** Guidelines only: 0..1 and the weight in the total. */
  score: number;
  weight: number;
}

export interface Target {
  label: string;
  price: number;
  /** Ratio of the reference wave this level is built from. */
  ratio: number;
}

export interface Invalidation {
  price: number;
  /** The candidate is dead when a bar CLOSES on this side of the price. */
  side: "above" | "below";
  reason: string;
}

export interface Candidate {
  id: string;
  degree: DegreeId;
  type: WaveType;
  /** Direction of the first leg (the trend for an impulse; the A leg for a correction). */
  dir: "up" | "down";
  /** complete: every wave of the pattern is known. developing: more waves are expected. */
  status: "complete" | "developing";
  /** Which waves are known, e.g. "1-2-3-4" or "A-B-C". */
  waves: string;
  points: WavePoint[];
  rules: RuleResult[];
  /** Weighted mean of the guideline scores, 0..1. Hard rules are pass/fail and not in the score. */
  score: number;
  invalidation: Invalidation;
  /** Where the next wave may go (developing candidates). */
  targets: Target[];
  /** Index of the bar at which the last point was confirmed. */
  knownAt: number;
}

export interface Snapshot {
  degree: DegreeId;
  /** The bar whose close confirmed the pivot that produced this snapshot. */
  index: number;
  t: number;
  /** The most recent confirmed pivots, oldest first. */
  pivots: Pivot[];
  /** Best first. Only labelings that pass every hard rule appear here. */
  candidates: Candidate[];
}

export type EwEvent =
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "invalidated"; degree: DegreeId; candidateId: string; index: number; t: number; price: number; reason: string };

/** What a page needs to draw: the latest snapshot per degree and which candidates have been invalidated since. */
export interface EwState {
  snapshots: Partial<Record<DegreeId, Snapshot>>;
  invalidated: Record<string, { index: number; t: number; price: number }>;
}
