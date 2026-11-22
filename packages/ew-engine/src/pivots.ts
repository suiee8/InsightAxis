import type { Pivot } from "./types";

interface Extreme {
  index: number;
  t: number;
  price: number;
}

/**
 * ATR-adaptive zigzag. A move is a swing only when price turns back by at least `k` ATR from its extreme, with
 * the ATR of the bar that makes the turn. The pivot is the extreme itself and is reported on the bar that confirms
 * the turn, so it arrives late and is never moved or removed afterwards (no repaint). Pivots alternate high, low.
 *
 * An outside bar that both extends the move and turns back is judged as an extension first; the turn is seen on a
 * later bar. The rule is the same in both directions, so a mirrored market gives mirrored pivots.
 */
export class AtrZigzag {
  readonly pivots: Pivot[] = [];
  private dir: 0 | 1 | -1 = 0;
  /** Highest high and lowest low since the last pivot (both tracked until a direction is chosen). */
  private hi: Extreme | null = null;
  private lo: Extreme | null = null;

  constructor(readonly k: number) {
    if (!(k > 0)) throw new RangeError("AtrZigzag: k must be > 0");
  }

  /** The extreme of the move in progress (not yet a pivot), or null before the first bar. */
  get provisional(): Extreme | null {
    return this.dir === 1 ? this.hi : this.dir === -1 ? this.lo : null;
  }

  /** Feed one closed bar. Returns the pivot confirmed by it, or null. */
  next(bar: { index: number; t: number; o: number; h: number; l: number; c: number }, atr: number): Pivot | null {
    const { index, t } = bar;
    const high: Extreme = { index, t, price: bar.h };
    const low: Extreme = { index, t, price: bar.l };
    if (this.hi === null || this.lo === null) {
      this.hi = high;
      this.lo = low;
    }
    const hi = this.hi;
    const lo = this.lo;
    if (Number.isNaN(atr)) {
      if (this.dir === 0) {
        if (bar.h > hi.price) this.hi = high;
        if (bar.l < lo.price) this.lo = low;
      }
      return null;
    }
    const need = this.k * atr;
    if (this.dir === 0) {
      if (bar.h > hi.price) this.hi = high;
      if (bar.l < lo.price) this.lo = low;
      const h2 = this.hi as Extreme;
      const l2 = this.lo as Extreme;
      if (h2.price - l2.price < need) return null;
      // Which came first? A bar that holds both extremes counts as low first when it closed up, high first when down.
      const lowFirst = h2.index === l2.index ? bar.c >= bar.o : l2.index < h2.index;
      if (lowFirst) {
        const p = this.make("low", l2, index, t);
        this.dir = 1;
        this.hi = h2;
        return p;
      }
      const p = this.make("high", h2, index, t);
      this.dir = -1;
      this.lo = l2;
      return p;
    }
    if (this.dir === 1) {
      if (bar.h > hi.price) {
        this.hi = high;
        return null;
      }
      if (hi.price - bar.l >= need) {
        const p = this.make("high", hi, index, t);
        this.dir = -1;
        this.lo = low;
        return p;
      }
      return null;
    }
    if (bar.l < lo.price) {
      this.lo = low;
      return null;
    }
    if (bar.h - lo.price >= need) {
      const p = this.make("low", lo, index, t);
      this.dir = 1;
      this.hi = high;
      return p;
    }
    return null;
  }

  private make(kind: "high" | "low", e: Extreme, confirmedIndex: number, confirmedT: number): Pivot {
    const p: Pivot = { kind, index: e.index, t: e.t, price: e.price, confirmedIndex, confirmedT };
    this.pivots.push(p);
    return p;
  }
}
