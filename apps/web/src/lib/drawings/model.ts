// Drawing model and geometry. Pure functions: no DOM, no chart library, fully unit-tested.
// Drawings are anchored in (time, price), so they survive timeframe changes and reloads.

export interface Pt {
  /** Epoch milliseconds (bar open time or any instant between/after bars). */
  t: number;
  p: number;
}

export type DrawingKind =
  | "trend"
  | "ray"
  | "hray"
  | "hline"
  | "vline"
  | "channel"
  | "fib"
  | "fibext"
  | "rect"
  | "measure"
  | "text"
  | "position";

export interface Drawing {
  id: string;
  kind: DrawingKind;
  /**
   * Anchor points. Position tool: [entry (t0, price), target (t1, price), stop (t0, price)];
   * long when target is above entry, short when below.
   */
  pts: Pt[];
  text?: string;
}

export const POINTS_NEEDED: Record<DrawingKind, number> = {
  trend: 2,
  ray: 2,
  hray: 1,
  hline: 1,
  vline: 1,
  channel: 3,
  fib: 2,
  fibext: 3,
  rect: 2,
  measure: 2,
  text: 1,
  position: 2, // the stop is derived (1:1) when the second point is placed
};

export const TOOL_LABEL: Record<DrawingKind, string> = {
  trend: "Trendline",
  ray: "Ray",
  hray: "Horizontal ray",
  hline: "Horizontal line",
  vline: "Vertical line",
  channel: "Parallel channel",
  fib: "Fib retracement",
  fibext: "Fib extension",
  rect: "Rectangle / zone",
  measure: "Measure",
  text: "Text",
  position: "Long/short position",
};

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;
export const FIB_EXT_LEVELS = [0, 0.618, 1, 1.272, 1.618, 2, 2.618] as const;

// ---- helpers -------------------------------------------------------------------------------------

export const isFiniteNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Completes a draft into stored points (e.g. derives the position tool's stop). */
export function finalize(kind: DrawingKind, pts: Pt[]): Pt[] {
  if (kind === "position" && pts.length === 2) {
    const [entry, target] = pts as [Pt, Pt];
    return [entry, target, { t: entry.t, p: entry.p - (target.p - entry.p) }]; // 1:1 to start with
  }
  return pts;
}

// ---- time <-> logical index ---------------------------------------------------------------------

/**
 * Fractional bar index of a time. Inside the data it interpolates between bars (so any instant has a
 * position); outside it extrapolates with the timeframe length, which is how drawings extend into the
 * future or the unloaded past.
 */
export function timeToLogical(times: ArrayLike<number>, tfMs: number, t: number): number {
  const n = times.length;
  if (n === 0) return 0;
  const first = times[0] as number;
  const last = times[n - 1] as number;
  if (t <= first) return (t - first) / tfMs;
  if (t >= last) return n - 1 + (t - last) / tfMs;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if ((times[mid] as number) <= t) lo = mid;
    else hi = mid;
  }
  const a = times[lo] as number;
  const b = times[hi] as number;
  return lo + (t - a) / (b - a);
}

export function logicalToTime(times: ArrayLike<number>, tfMs: number, logical: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (logical <= 0) return (times[0] as number) + logical * tfMs;
  if (logical >= n - 1) return (times[n - 1] as number) + (logical - (n - 1)) * tfMs;
  const lo = Math.floor(logical);
  const a = times[lo] as number;
  const b = times[lo + 1] as number;
  return a + (logical - lo) * (b - a);
}

// ---- screen geometry ----------------------------------------------------------------------------------

export interface Mapper {
  x(t: number): number | null;
  y(p: number): number | null;
  t(x: number): number | null;
  p(y: number): number | null;
  /** Plot area size in CSS pixels (price axis excluded). */
  width: number;
  height: number;
  tfMs: number;
}

export interface Seg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function distToSegment(px: number, py: number, s: Seg): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / len2));
  return Math.hypot(px - (s.x1 + u * dx), py - (s.y1 + u * dy));
}

/** Clip the line through `s` to the rectangle [0,w]x[0,h]; `left`/`right` choose which ends extend past the points. */
export function clipLine(s: Seg, w: number, h: number, left: boolean, right: boolean): Seg | null {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  if (dx === 0 && dy === 0) return null;
  // Parametric: P(u) = P1 + u * d. u in [0,1] is the drawn segment; extension adds (-inf,0) / (1,inf).
  let u0 = left ? Number.NEGATIVE_INFINITY : 0;
  let u1 = right ? Number.POSITIVE_INFINITY : 1;
  const clip = (p: number, q: number): boolean => {
    // p*u <= q
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > u1) return false;
      if (r > u0) u0 = r;
    } else {
      if (r < u0) return false;
      if (r < u1) u1 = r;
    }
    return true;
  };
  if (!clip(-dx, s.x1) || !clip(dx, w - s.x1) || !clip(-dy, s.y1) || !clip(dy, h - s.y1)) return null;
  if (u0 > u1) return null;
  return { x1: s.x1 + u0 * dx, y1: s.y1 + u0 * dy, x2: s.x1 + u1 * dx, y2: s.y1 + u1 * dy };
}

// ---- financial helpers -------------------------------------------------------------------------------------

export function fibRetracement(a: Pt, b: Pt, levels: readonly number[] = FIB_LEVELS): { level: number; price: number }[] {
  // 0 at the end of the move (b), 1 at its start (a): the level is how much of the move was given back.
  return levels.map((level) => ({ level, price: b.p + (a.p - b.p) * level }));
}

export function fibExtension(a: Pt, b: Pt, c: Pt, levels: readonly number[] = FIB_EXT_LEVELS): { level: number; price: number }[] {
  // Project the A->B move from C.
  return levels.map((level) => ({ level, price: c.p + (b.p - a.p) * level }));
}

export interface Measure {
  dPrice: number;
  pct: number;
  bars: number;
  ms: number;
}

export function measure(a: Pt, b: Pt, tfMs: number): Measure {
  return { dPrice: b.p - a.p, pct: a.p === 0 ? Number.NaN : ((b.p - a.p) / a.p) * 100, bars: Math.round((b.t - a.t) / tfMs), ms: b.t - a.t };
}

export interface PositionStats {
  side: "long" | "short";
  entry: number;
  target: number;
  stop: number;
  risk: number;
  reward: number;
  /** Reward / risk; NaN when risk is zero. */
  rr: number;
  riskPct: number;
  rewardPct: number;
  /** False when the stop is on the wrong side of the entry (or the target is not beyond it). */
  valid: boolean;
}

export function positionStats(d: Pick<Drawing, "pts">): PositionStats | null {
  const [entry, target, stop] = d.pts;
  if (!entry || !target || !stop) return null;
  const side = target.p >= entry.p ? "long" : "short";
  const risk = Math.abs(entry.p - stop.p);
  const reward = Math.abs(target.p - entry.p);
  const stopOk = side === "long" ? stop.p < entry.p : stop.p > entry.p;
  return {
    side,
    entry: entry.p,
    target: target.p,
    stop: stop.p,
    risk,
    reward,
    rr: risk === 0 ? Number.NaN : reward / risk,
    riskPct: entry.p === 0 ? Number.NaN : (risk / entry.p) * 100,
    rewardPct: entry.p === 0 ? Number.NaN : (reward / entry.p) * 100,
    valid: stopOk && reward > 0 && risk > 0,
  };
}

/** Result of the open position at `last`, in R (multiples of the initial risk). Negative when against the trade. */
export function openR(s: PositionStats, last: number): number {
  if (s.risk === 0) return Number.NaN;
  return (s.side === "long" ? last - s.entry : s.entry - last) / s.risk;
}

/** Position size for a risk budget: units = riskAmount / |entry - stop|. */
export function positionSize(s: PositionStats, riskAmount: number): number {
  return s.risk === 0 ? Number.NaN : riskAmount / s.risk;
}

// ---- hit testing and handles --------------------------------------------------------------------------------

export interface Handle {
  /** Index into `pts`. */
  index: number;
  x: number;
  y: number;
}

export interface Hit {
  id: string;
  part: "handle" | "body";
  handle?: number;
}

function screenPts(d: Drawing, m: Mapper): { x: number; y: number }[] | null {
  const out: { x: number; y: number }[] = [];
  for (const q of d.pts) {
    const x = m.x(q.t);
    const y = m.y(q.p);
    if (x === null || y === null) return null;
    out.push({ x, y });
  }
  return out;
}

/** Where each handle is drawn. One-point tools get one handle; the position tool's stop handle sits at the right edge. */
export function handlesOf(d: Drawing, m: Mapper): Handle[] {
  const s = screenPts(d, m);
  if (!s) return [];
  switch (d.kind) {
    case "hline":
      return [{ index: 0, x: Math.min(m.width - 12, Math.max(12, m.width * 0.5)), y: (s[0] as { y: number }).y }];
    case "vline":
      return [{ index: 0, x: (s[0] as { x: number }).x, y: Math.min(m.height - 12, Math.max(12, m.height * 0.5)) }];
    case "position": {
      const [e, t, st] = s as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
      return [
        { index: 0, x: e.x, y: e.y },
        { index: 1, x: t.x, y: t.y },
        { index: 2, x: t.x, y: st.y },
      ];
    }
    default:
      return s.map((q, index) => ({ index, x: q.x, y: q.y }));
  }
}

/** Line segments that make up a drawing on screen (used for hit-testing). */
export function segmentsOf(d: Drawing, m: Mapper): Seg[] {
  const s = screenPts(d, m);
  if (!s) return [];
  const W = m.width;
  const H = m.height;
  const seg = (a: { x: number; y: number }, b: { x: number; y: number }): Seg => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  const out: Seg[] = [];
  const push = (v: Seg | null): void => {
    if (v) out.push(v);
  };
  switch (d.kind) {
    case "trend":
    case "measure":
      push(seg(s[0]!, s[1]!));
      break;
    case "ray":
      push(clipLine(seg(s[0]!, s[1]!), W, H, false, true));
      break;
    case "hray":
      push({ x1: s[0]!.x, y1: s[0]!.y, x2: W, y2: s[0]!.y });
      break;
    case "hline":
      push({ x1: 0, y1: s[0]!.y, x2: W, y2: s[0]!.y });
      break;
    case "vline":
      push({ x1: s[0]!.x, y1: 0, x2: s[0]!.x, y2: H });
      break;
    case "channel": {
      const [a, b, c] = d.pts as [Pt, Pt, Pt];
      push(clipLine(seg(s[0]!, s[1]!), W, H, true, true));
      const slope = b.t === a.t ? 0 : (b.p - a.p) / (b.t - a.t);
      const off = c.p - (a.p + slope * (c.t - a.t));
      const ya = m.y(a.p + off);
      const yb = m.y(b.p + off);
      if (ya !== null && yb !== null) push(clipLine({ x1: s[0]!.x, y1: ya, x2: s[1]!.x, y2: yb }, W, H, true, true));
      break;
    }
    case "rect": {
      const [a, b] = s as [{ x: number; y: number }, { x: number; y: number }];
      push(seg(a, { x: b.x, y: a.y }));
      push(seg({ x: b.x, y: a.y }, b));
      push(seg(b, { x: a.x, y: b.y }));
      push(seg({ x: a.x, y: b.y }, a));
      break;
    }
    case "fib": {
      const [a, b] = d.pts as [Pt, Pt];
      const x1 = s[0]!.x;
      const x2 = s[1]!.x;
      for (const l of fibRetracement(a, b)) {
        const y = m.y(l.price);
        if (y !== null) push({ x1: Math.min(x1, x2), y1: y, x2: Math.max(x1, x2), y2: y });
      }
      push(seg(s[0]!, s[1]!));
      break;
    }
    case "fibext": {
      const [a, b, c] = d.pts as [Pt, Pt, Pt];
      push(seg(s[0]!, s[1]!));
      push(seg(s[1]!, s[2]!));
      const x1 = s[2]!.x;
      for (const l of fibExtension(a, b, c)) {
        const y = m.y(l.price);
        if (y !== null) push({ x1, y1: y, x2: W, y2: y });
      }
      break;
    }
    case "position": {
      const [e, t, st] = s as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
      const L = Math.min(e.x, t.x);
      const R = Math.max(e.x, t.x);
      push({ x1: L, y1: e.y, x2: R, y2: e.y });
      push({ x1: L, y1: t.y, x2: R, y2: t.y });
      push({ x1: L, y1: st.y, x2: R, y2: st.y });
      push({ x1: L, y1: Math.min(t.y, st.y), x2: L, y2: Math.max(t.y, st.y) });
      push({ x1: R, y1: Math.min(t.y, st.y), x2: R, y2: Math.max(t.y, st.y) });
      break;
    }
    case "text":
      break;
  }
  return out;
}

function insideBox(d: Drawing, m: Mapper, x: number, y: number): boolean {
  const s = screenPts(d, m);
  if (!s) return false;
  if (d.kind === "rect") {
    const [a, b] = s as [{ x: number; y: number }, { x: number; y: number }];
    return x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y);
  }
  if (d.kind === "position") {
    const [e, t, st] = s as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
    return x >= Math.min(e.x, t.x) && x <= Math.max(e.x, t.x) && y >= Math.min(t.y, st.y, e.y) && y <= Math.max(t.y, st.y, e.y);
  }
  if (d.kind === "text") {
    const a = s[0] as { x: number; y: number };
    const w = Math.max(24, (d.text?.length ?? 1) * 7 + 12);
    return x >= a.x - 4 && x <= a.x + w && y >= a.y - 16 && y <= a.y + 6;
  }
  return false;
}

/**
 * Topmost drawing under (x, y), handles first. `selected` gets handle priority so a drawing can
 * be resized even when another one overlaps it.
 */
export function hitTest(drawings: readonly Drawing[], m: Mapper, x: number, y: number, tol: number, selected?: string | null): Hit | null {
  const order = [...drawings].reverse();
  if (selected) {
    const sel = drawings.find((d) => d.id === selected);
    if (sel) for (const h of handlesOf(sel, m)) if (Math.hypot(x - h.x, y - h.y) <= tol + 2) return { id: sel.id, part: "handle", handle: h.index };
  }
  for (const d of order) {
    for (const h of handlesOf(d, m)) if (Math.hypot(x - h.x, y - h.y) <= tol) return { id: d.id, part: "handle", handle: h.index };
  }
  for (const d of order) {
    if (insideBox(d, m, x, y)) return { id: d.id, part: "body" };
    for (const s of segmentsOf(d, m)) if (distToSegment(x, y, s) <= tol) return { id: d.id, part: "body" };
  }
  return null;
}

// ---- editing ------------------------------------------------------------------------------------------------

export function translate(d: Drawing, dt: number, dp: number): Drawing {
  return { ...d, pts: d.pts.map((q) => ({ t: q.t + dt, p: q.p + dp })) };
}

/** Move one handle to a new (time, price). One-axis tools only take the axis they have. */
export function moveHandle(d: Drawing, index: number, to: Pt): Drawing {
  const pts = d.pts.map((q) => ({ ...q }));
  const q = pts[index];
  if (!q) return d;
  switch (d.kind) {
    case "hline":
      q.p = to.p;
      break;
    case "vline":
      q.t = to.t;
      break;
    case "position": {
      const [entry, target, stop] = pts as [Pt, Pt, Pt];
      if (index === 0) {
        entry.t = to.t;
        entry.p = to.p;
        stop.t = to.t;
      } else if (index === 1) {
        target.t = to.t;
        target.p = to.p;
      } else {
        stop.p = to.p;
      }
      break;
    }
    default:
      q.t = to.t;
      q.p = to.p;
  }
  return { ...d, pts };
}

// ---- persistence format ------------------------------------------------------------------------------------------

export const MAX_DRAWINGS = 300;
const KINDS = new Set<string>(Object.keys(POINTS_NEEDED));

/** Parse and validate stored drawings. Anything malformed is dropped; the rest is kept. */
export function parseDrawings(raw: unknown): Drawing[] {
  if (!Array.isArray(raw)) return [];
  const out: Drawing[] = [];
  for (const item of raw) {
    if (out.length >= MAX_DRAWINGS) break;
    if (typeof item !== "object" || item === null) continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== "string" || o.id.length === 0 || o.id.length > 64) continue;
    if (typeof o.kind !== "string" || !KINDS.has(o.kind)) continue;
    const kind = o.kind as DrawingKind;
    const need = kind === "position" || kind === "channel" ? 3 : POINTS_NEEDED[kind];
    if (!Array.isArray(o.pts) || o.pts.length !== need) continue;
    const pts: Pt[] = [];
    let ok = true;
    for (const q of o.pts) {
      const r = q as Record<string, unknown>;
      if (!r || !isFiniteNum(r.t) || !isFiniteNum(r.p)) {
        ok = false;
        break;
      }
      pts.push({ t: r.t, p: r.p });
    }
    if (!ok) continue;
    const d: Drawing = { id: o.id, kind, pts };
    if (typeof o.text === "string") d.text = o.text.slice(0, 200);
    out.push(d);
  }
  return out;
}
