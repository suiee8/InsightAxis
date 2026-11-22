import { zigzag } from "./swings";
import type { ChartKind, ChartPatternEvent, Pt, Series, Swing } from "./types";

export interface ChartParams {
  /** Two peaks (or troughs) count as equal when they differ by at most this many ATR. */
  equalAtr: number;
  /** Minimum height of a pattern, in ATR. */
  minDepthAtr: number;
  /** Peaks of a double top / bottom must be at least this many bars apart, and no more than maxSpan. */
  minBars: number;
  maxSpan: number;
  /** After the last swing, a breakout must come within this many bars or the pattern is dropped. */
  maxWait: number;
  /** Head and shoulders: the shoulders may differ by this fraction of the head's height. */
  shoulderTol: number;
  /** Triangles: a boundary is flat when it drifts at most flatAtr ATR over the pattern, sloped when at least slopeAtr. */
  flatAtr: number;
  slopeAtr: number;
}

export const DEFAULT_CHART: ChartParams = { equalAtr: 1, minDepthAtr: 3, minBars: 10, maxSpan: 150, maxWait: 40, shoulderTol: 0.35, flatAtr: 0.5, slopeAtr: 1 };

interface Candidate {
  key: string;
  kind: ChartKind;
  /** Breakout directions that confirm the pattern. */
  allow: ("bull" | "bear")[];
  points: Pt[];
  /** Boundary crossed by a bear breakout (lower boundary) and by a bull breakout (upper boundary). */
  lower: [Pt, Pt] | null;
  upper: [Pt, Pt] | null;
  height: number;
  expires: number;
  /** A close beyond this price on the far side cancels the pattern. */
  cancelAbove: number | null;
  cancelBelow: number | null;
  /** Triangles stop at the apex. */
  apexT: number | null;
}

/** Price of the line through a and b at time t (extended on both sides). */
export function lineAt(line: readonly [Pt, Pt], t: number): number {
  const [a, b] = line;
  return b.t === a.t ? a.p : a.p + ((b.p - a.p) * (t - a.t)) / (b.t - a.t);
}

const pt = (s: Swing): Pt => ({ t: s.t, p: s.price });

/**
 * Chart patterns from confirmed swings: double top and bottom, head and shoulders (and inverse), and
 * ascending, descending and symmetrical triangles.
 *
 * A pattern is reported only when it is CONFIRMED by a close through its neckline or boundary, on that
 * closing bar. While it is forming nothing is reported, so nothing is drawn and later redrawn.
 * Targets are measured moves (pattern height projected from the breakout level).
 */
export class ChartPatterns {
  private all: Swing[] = [];
  private pending = new Map<string, Candidate>();
  private done = new Set<string>();

  constructor(readonly p: ChartParams = DEFAULT_CHART) {}

  next(s: Series, confirmed: readonly Swing[]): ChartPatternEvent[] {
    const i = s.length - 1;
    const atr = s.atr[i] as number;
    if (Number.isNaN(atr)) return [];
    if (confirmed.length) {
      this.all.push(...confirmed);
      if (this.all.length > 40) this.all = this.all.slice(-40);
      this.discover(i, atr);
    }
    const out: ChartPatternEvent[] = [];
    const c = s.c[i] as number;
    const t = s.t[i] as number;
    for (const [key, cand] of this.pending) {
      if (i > cand.expires || (cand.apexT !== null && t > cand.apexT)) {
        this.pending.delete(key);
        continue;
      }
      if ((cand.cancelAbove !== null && c > cand.cancelAbove) || (cand.cancelBelow !== null && c < cand.cancelBelow)) {
        this.pending.delete(key);
        continue;
      }
      let dir: "bull" | "bear" | null = null;
      let level = 0;
      if (cand.allow.includes("bear") && cand.lower && c < lineAt(cand.lower, t)) {
        dir = "bear";
        level = lineAt(cand.lower, t);
      } else if (cand.allow.includes("bull") && cand.upper && c > lineAt(cand.upper, t)) {
        dir = "bull";
        level = lineAt(cand.upper, t);
      }
      if (!dir) continue;
      this.pending.delete(key);
      this.done.add(key);
      const line = (dir === "bear" ? cand.lower : cand.upper) as [Pt, Pt];
      const other = dir === "bear" ? cand.upper : cand.lower;
      out.push({
        id: `chart:${cand.key}:${t}`,
        layer: "chart",
        kind: cand.kind,
        dir,
        points: cand.points,
        line,
        line2: cand.kind.endsWith("triangle") ? other : null,
        target: dir === "bear" ? level - cand.height : level + cand.height,
        level,
        index: i,
        t,
      });
    }
    return out;
  }

  private add(c: Candidate): void {
    if (!this.pending.has(c.key) && !this.done.has(c.key)) this.pending.set(c.key, c);
  }

  private discover(i: number, atr: number): void {
    const z = zigzag(this.all);
    const last = this.all[this.all.length - 1] as Swing;
    // Only patterns whose final swing was confirmed by this bar are new.
    if (z[z.length - 1] !== last) return;
    const n = z.length;
    const p = this.p;
    const expires = i + p.maxWait;
    if (n >= 3) this.double(z.slice(-3), atr, expires);
    if (n >= 5) this.headAndShoulders(z.slice(-5), atr, expires);
    if (n >= 4) this.triangle(z.slice(-4), atr, expires);
  }

  private double(z: Swing[], atr: number, expires: number): void {
    const [a, mid, b] = z as [Swing, Swing, Swing];
    const p = this.p;
    const top = a.kind === "high";
    if (b.kind !== a.kind || mid.kind === a.kind) return;
    if (Math.abs(a.price - b.price) > p.equalAtr * atr) return;
    const depth = top ? Math.min(a.price, b.price) - mid.price : mid.price - Math.max(a.price, b.price);
    if (depth < p.minDepthAtr * atr) return;
    const bars = b.index - a.index;
    if (bars < p.minBars || bars > p.maxSpan) return;
    const neck: [Pt, Pt] = [
      { t: mid.t, p: mid.price },
      { t: b.t, p: mid.price },
    ];
    const peak = top ? Math.max(a.price, b.price) : Math.min(a.price, b.price);
    this.add({
      key: `${top ? "double-top" : "double-bottom"}:${a.t}:${b.t}`,
      kind: top ? "double-top" : "double-bottom",
      allow: [top ? "bear" : "bull"],
      points: [pt(a), pt(mid), pt(b)],
      lower: top ? neck : null,
      upper: top ? null : neck,
      height: Math.abs((a.price + b.price) / 2 - mid.price),
      expires,
      cancelAbove: top ? peak + p.equalAtr * atr : null,
      cancelBelow: top ? null : peak - p.equalAtr * atr,
      apexT: null,
    });
  }

  private headAndShoulders(z: Swing[], atr: number, expires: number): void {
    const [ls, t1, head, t2, rs] = z as [Swing, Swing, Swing, Swing, Swing];
    const p = this.p;
    const top = ls.kind === "high";
    const sgn = top ? 1 : -1;
    if (rs.kind !== ls.kind || head.kind !== ls.kind) return;
    // The head must beat both shoulders, by at least one ATR.
    const shoulder = top ? Math.max(ls.price, rs.price) : Math.min(ls.price, rs.price);
    if (sgn * (head.price - shoulder) < atr) return;
    const neckAtHead = lineAt([pt(t1), pt(t2)], head.t);
    const height = Math.abs(head.price - neckAtHead);
    if (height < p.minDepthAtr * atr) return;
    if (Math.abs(ls.price - rs.price) > p.shoulderTol * height) return;
    if (rs.index - ls.index > p.maxSpan) return;
    const neck: [Pt, Pt] = [pt(t1), pt(t2)];
    this.add({
      key: `${top ? "head-and-shoulders" : "inverse-head-and-shoulders"}:${ls.t}:${rs.t}`,
      kind: top ? "head-and-shoulders" : "inverse-head-and-shoulders",
      allow: [top ? "bear" : "bull"],
      points: [pt(ls), pt(t1), pt(head), pt(t2), pt(rs)],
      lower: top ? neck : null,
      upper: top ? null : neck,
      height,
      expires,
      cancelAbove: top ? head.price : null,
      cancelBelow: top ? null : head.price,
      apexT: null,
    });
  }

  private triangle(z: Swing[], atr: number, expires: number): void {
    const p = this.p;
    const highs = z.filter((s) => s.kind === "high");
    const lows = z.filter((s) => s.kind === "low");
    if (highs.length !== 2 || lows.length !== 2) return;
    const [ha, hb] = highs as [Swing, Swing];
    const [la, lb] = lows as [Swing, Swing];
    if (hb.index === ha.index || lb.index === la.index) return;
    const first = z[0] as Swing;
    const lastS = z[3] as Swing;
    const span = lastS.index - first.index;
    if (span < 2 * p.minBars || span > p.maxSpan) return;
    const upper: [Pt, Pt] = [pt(ha), pt(hb)];
    const lower: [Pt, Pt] = [pt(la), pt(lb)];
    const drift = (line: [Pt, Pt], a: Swing, b: Swing): number => ((line[1].p - line[0].p) / (b.index - a.index)) * span;
    const du = drift(upper, ha, hb);
    const dl = drift(lower, la, lb);
    const width = (t: number): number => lineAt(upper, t) - lineAt(lower, t);
    const w0 = width(first.t);
    const w1 = width(lastS.t);
    if (!(w0 >= p.minDepthAtr * atr) || !(w1 > 0) || w1 > 0.8 * w0) return; // must narrow, and not yet have crossed
    let kind: ChartKind | null = null;
    if (Math.abs(du) <= p.flatAtr * atr && dl >= p.slopeAtr * atr) kind = "ascending-triangle";
    else if (Math.abs(dl) <= p.flatAtr * atr && du <= -p.slopeAtr * atr) kind = "descending-triangle";
    else if (du <= -0.5 * p.slopeAtr * atr && dl >= 0.5 * p.slopeAtr * atr) kind = "symmetrical-triangle";
    if (!kind) return;
    // Apex: where the boundaries meet (width reaches zero), as a time.
    const slopeT = (w1 - w0) / (lastS.t - first.t);
    const apexT = slopeT < 0 ? first.t + (0 - w0) / slopeT : null;
    // A newer swing replaces the earlier triangle candidate.
    for (const k of [...this.pending.keys()]) if (k.includes("triangle:")) this.pending.delete(k);
    this.add({
      key: `${kind}:${first.t}:${lastS.t}`,
      kind,
      allow: ["bull", "bear"],
      points: z.map(pt),
      lower,
      upper,
      height: w0,
      expires,
      cancelAbove: null,
      cancelBelow: null,
      apexT,
    });
  }
}
