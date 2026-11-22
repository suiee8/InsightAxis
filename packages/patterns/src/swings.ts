import type { Series, Swing } from "./types";

export interface SwingParams {
  /** Bars on each side that must be lower (highs) or higher (lows) than the pivot. */
  left: number;
  right: number;
  /**
   * A pivot only counts when it is at least this many ATR away from the previous accepted swing of the
   * other kind. It keeps small wiggles out of every engine built on swings.
   */
  minAtr: number;
}

export const DEFAULT_SWINGS: SwingParams = { left: 3, right: 3, minAtr: 1 };

/**
 * Fractal swing detector. A bar is a swing high when its high is strictly above the `left` highs before it
 * and not below the `right` highs after it (mirrored for lows). The swing is known `right` bars later, and
 * it is never changed or removed afterwards: there is no repaint.
 */
export class SwingDetector {
  readonly swings: Swing[] = [];
  private lastHigh: Swing | null = null;
  private lastLow: Swing | null = null;
  private prevHigh: Swing | null = null;
  private prevLow: Swing | null = null;

  constructor(readonly params: SwingParams = DEFAULT_SWINGS) {
    if (!(params.left >= 1 && params.right >= 1)) throw new RangeError("swings: left and right must be >= 1");
  }

  /** Call once per closed bar (the bar at index `s.length - 1`). Returns the swings confirmed by this bar. */
  next(s: Series): Swing[] {
    const i = s.length - 1;
    const { left, right, minAtr } = this.params;
    const c = i - right;
    const atr = s.atr[i] as number;
    if (c - left < 0 || Number.isNaN(atr)) return [];
    // Both tests are made against the state before this bar, so a bar that is a pivot high and a pivot low
    // (an outside bar) is judged the same way up and down.
    const high = s.h[c] as number;
    const low = s.l[c] as number;
    // The previous accepted swing of the other kind must be far enough away.
    const isHigh = this.isPivot(s.h, c, -1) && (!this.lastLow || high - this.lastLow.price >= minAtr * atr);
    const isLow = this.isPivot(s.l, c, 1) && (!this.lastHigh || this.lastHigh.price - low >= minAtr * atr);
    const out: Swing[] = [];
    if (isHigh && isLow) {
      // An outside bar is both. Keep the sequence alternating: after a high comes the low, and the other way
      // round; with no history, a rising bar is taken to have made its low first. This rule is symmetric.
      const prev = this.swings[this.swings.length - 1];
      const lowFirst = prev ? prev.kind === "high" : (s.c[c] as number) >= (s.o[c] as number);
      if (lowFirst) out.push(this.make(s, "low", c, i, low), this.make(s, "high", c, i, high));
      else out.push(this.make(s, "high", c, i, high), this.make(s, "low", c, i, low));
      return out;
    }
    if (isHigh) out.push(this.make(s, "high", c, i, high));
    if (isLow) out.push(this.make(s, "low", c, i, low));
    return out;
  }

  private make(s: Series, kind: "high" | "low", c: number, i: number, price: number): Swing {
    const prev = kind === "high" ? this.lastHigh : this.lastLow;
    let label: Swing["label"] = null;
    if (prev) label = kind === "high" ? (price > prev.price ? "HH" : "LH") : price > prev.price ? "HL" : "LL";
    const swing: Swing = { kind, index: c, t: s.t[c] as number, price, confirmedIndex: i, confirmedT: s.t[i] as number, label };
    if (kind === "high") {
      this.prevHigh = this.lastHigh;
      this.lastHigh = swing;
    } else {
      this.prevLow = this.lastLow;
      this.lastLow = swing;
    }
    this.swings.push(swing);
    return swing;
  }

  /** dir -1: swing high (strictly above the left side, not below the right side). dir 1: swing low. */
  private isPivot(v: number[], c: number, dir: -1 | 1): boolean {
    const x = v[c] as number;
    const { left, right } = this.params;
    for (let j = c - left; j < c; j++) if (dir === -1 ? (v[j] as number) >= x : (v[j] as number) <= x) return false;
    for (let j = c + 1; j <= c + right; j++) if (dir === -1 ? (v[j] as number) > x : (v[j] as number) < x) return false;
    return true;
  }

  get latestHigh(): Swing | null {
    return this.lastHigh;
  }

  get latestLow(): Swing | null {
    return this.lastLow;
  }

  /** Swings before the latest of each kind (used by tests and chart patterns). */
  get previous(): { high: Swing | null; low: Swing | null } {
    return { high: this.prevHigh, low: this.prevLow };
  }
}

/**
 * Alternating view of a swing list: consecutive swings of the same kind are merged by keeping the more
 * extreme one. Used by the chart-pattern engine; it does not change the swings themselves.
 */
export function zigzag(swings: readonly Swing[]): Swing[] {
  const out: Swing[] = [];
  for (const s of swings) {
    const last = out[out.length - 1];
    if (last && last.kind === s.kind) {
      if (s.kind === "high" ? s.price > last.price : s.price < last.price) out[out.length - 1] = s;
    } else out.push(s);
  }
  return out;
}
