import { Atr, type Bar } from "@insightaxis/indicators";
import { AtrZigzag } from "./pivots";
import { evaluateCorrection, evaluateImpulse, type Evaluation } from "./rules";
import { DEFAULT_DEGREES, type Candidate, type Degree, type DegreeId, type EwEvent, type EwState, type Pivot, type Snapshot, type WavePoint, type WaveType } from "./types";

/** Version of the rules. Anything that cites a candidate also cites this. */
export const EW_VERSION = "1.0.1";

const MAX_CANDIDATES = 6;
const IMPULSE_LABELS = ["0", "1", "2", "3", "4", "5"];
const CORRECTION_LABELS = ["0", "A", "B", "C"];

function toCandidate(degree: DegreeId, type: WaveType, window: readonly Pivot[], ev: Evaluation): Candidate {
  const labels = type === "impulse" ? IMPULSE_LABELS : CORRECTION_LABELS;
  const points: WavePoint[] = window.map((p, i) => ({ label: labels[i] as string, t: p.t, price: p.price, index: p.index }));
  const first = window[0] as Pivot;
  const last = window[window.length - 1] as Pivot;
  const dir = (window[1] as Pivot).price > first.price ? "up" : "down";
  return {
    id: `${degree}:${type}:${first.t}:${last.t}`,
    degree,
    type,
    dir,
    status: ev.status,
    waves: ev.waves,
    points,
    rules: ev.rules,
    score: ev.score,
    invalidation: ev.invalidation,
    targets: ev.targets,
    knownAt: last.confirmedIndex,
  };
}

/**
 * Every labeling of the latest pivots that passes all hard rules, best first. Windows end at the newest pivot or the
 * one before it (the latter only when the count is finished): impulses of 4, 5 and 6 pivots (waves 1-2-3, 1-2-3-4, 1-2-3-4-5) and corrections of 3 and 4 pivots (A-B, A-B-C).
 * Pure function of the pivots; the engine calls it when a new pivot is confirmed.
 */
export function enumerateCandidates(degree: DegreeId, pivots: readonly Pivot[]): Candidate[] {
  const out: Candidate[] = [];
  const n = pivots.length;
  for (const skip of [0, 1]) {
    const end = n - 1 - skip;
    for (let m = 3; m <= 6; m++) {
      const start = end - m + 1;
      if (start < 0) continue;
      const window = pivots.slice(start, end + 1);
      if (m >= 4) {
        const ev = evaluateImpulse(window.map((p) => p.price));
        // A "developing" count that stops before the newest pivot is stale: that pivot either carried it forward
        // (a longer window covers it) or contradicted it. Only finished counts are kept at that distance.
        if (ev?.valid && (skip === 0 || ev.status === "complete")) out.push(toCandidate(degree, "impulse", window, ev));
      }
      if (m <= 4) {
        const ev = evaluateCorrection(window.map((p) => p.price));
        if (ev?.zigzag.valid && (skip === 0 || ev.zigzag.status === "complete")) out.push(toCandidate(degree, "zigzag", window, ev.zigzag));
        if (ev?.flat.valid && (skip === 0 || ev.flat.status === "complete")) out.push(toCandidate(degree, "flat", window, ev.flat));
      }
    }
  }
  out.sort((a, b) => b.score - a.score || b.points.length - a.points.length || b.knownAt - a.knownAt);
  return out.slice(0, MAX_CANDIDATES);
}

interface Track {
  degree: Degree;
  zz: AtrZigzag;
  snapshot: Snapshot | null;
  /** Candidates of the latest snapshot that a close has already invalidated. */
  dead: Set<string>;
}

/**
 * Elliott Wave candidates at several degrees, from closed bars only.
 *
 * Per degree: an ATR-adaptive zigzag confirms pivots (late, never revised); each new pivot produces a snapshot of
 * the labelings that satisfy every hard rule, ranked by guideline score; each later close is checked against the
 * invalidation level of every candidate in the latest snapshot. An invalidation is an event, not an edit.
 * The engine names candidates; it never picks one count as "the" answer.
 */
export class EwEngine {
  private atr = new Atr(14);
  private tracks: Track[];
  private index = -1;
  private lastT = Number.NEGATIVE_INFINITY;
  private invalidated: EwState["invalidated"] = {};

  constructor(readonly degrees: readonly Degree[] = DEFAULT_DEGREES) {
    this.tracks = degrees.map((d) => ({ degree: d, zz: new AtrZigzag(d.atr), snapshot: null, dead: new Set<string>() }));
  }

  get length(): number {
    return this.index + 1;
  }

  get lastTime(): number {
    return this.lastT;
  }

  next(bar: Bar): EwEvent[] {
    if (!bar.closed) throw new Error("EwEngine.next: only closed bars");
    if (bar.t <= this.lastT) throw new Error(`EwEngine.next: t=${bar.t} is not after ${this.lastT}`);
    this.index++;
    this.lastT = bar.t;
    const i = this.index;
    const a = this.atr.next(bar);
    const atr = a ?? Number.NaN;
    const out: EwEvent[] = [];
    for (const tr of this.tracks) {
      // 1. Candidates already on the table are checked against this close first.
      if (tr.snapshot) {
        for (const c of tr.snapshot.candidates) {
          if (tr.dead.has(c.id) || i <= c.knownAt) continue;
          const px = c.invalidation.price;
          if (c.invalidation.side === "below" ? bar.c < px : bar.c > px) {
            tr.dead.add(c.id);
            this.invalidated[c.id] = { index: i, t: bar.t, price: bar.c };
            out.push({ type: "invalidated", degree: tr.degree.id, candidateId: c.id, index: i, t: bar.t, price: bar.c, reason: c.invalidation.reason });
          }
        }
      }
      // 2. A new pivot makes a new snapshot.
      const p = tr.zz.next({ index: i, t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c }, atr);
      if (p) {
        const snap: Snapshot = {
          degree: tr.degree.id,
          index: i,
          t: bar.t,
          pivots: tr.zz.pivots.slice(-12),
          candidates: enumerateCandidates(tr.degree.id, tr.zz.pivots),
        };
        tr.snapshot = snap;
        tr.dead = new Set(snap.candidates.filter(c => this.invalidated[c.id]).map(c => c.id));
        out.push({ type: "snapshot", snapshot: snap });
      }
    }
    return out;
  }

  /** Batch over closed bars (a trailing forming bar is skipped); returns the events of every bar. */
  load(bars: readonly Bar[]): EwEvent[] {
    const out: EwEvent[] = [];
    for (const b of bars) if (b.closed) out.push(...this.next(b));
    return out;
  }

  /** Latest snapshot per degree plus which candidates have been invalidated since. */
  state(): EwState {
    const snapshots: EwState["snapshots"] = {};
    for (const tr of this.tracks) if (tr.snapshot) snapshots[tr.degree.id] = tr.snapshot;
    const invalidated: EwState["invalidated"] = {};
    for (const tr of this.tracks) for (const id of tr.dead) invalidated[id] = this.invalidated[id] as { index: number; t: number; price: number };
    return { snapshots, invalidated };
  }

  /** All confirmed pivots of a degree (for tests and the Phase 6 tools). */
  pivots(degree: DegreeId): readonly Pivot[] {
    return this.tracks.find((t) => t.degree.id === degree)?.zz.pivots ?? [];
  }
}

/** Applies engine events to a state, the way the page does. */
export function applyEwEvents(state: EwState, events: readonly EwEvent[]): EwState {
  const snapshots = { ...state.snapshots };
  const invalidated = { ...state.invalidated };
  for (const e of events) {
    if (e.type === "snapshot") {
      snapshots[e.snapshot.degree] = e.snapshot;
      // A new snapshot replaces the old candidates; their invalidations are no longer relevant to it.
    } else {
      invalidated[e.candidateId] = { index: e.index, t: e.t, price: e.price };
    }
  }
  return { snapshots, invalidated };
}
