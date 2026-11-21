import type { Bar, Streaming } from "./types";

export interface HaValue {
  o: number;
  h: number;
  l: number;
  c: number;
}

/**
 * Streaming Heikin-Ashi transform. The first bar opens at (o + c) / 2; later
 * bars open at the midpoint of the previous HA body. Closed HA bars never
 * change; the forming HA bar updates with its source bar.
 */
export class HeikinAshi implements Streaming<Bar, HaValue> {
  private prevOpen = Number.NaN;
  private prevClose = Number.NaN;

  next(bar: Bar): HaValue {
    const v = this.peek(bar);
    this.prevOpen = v.o;
    this.prevClose = v.c;
    return v;
  }

  peek(bar: Bar): HaValue {
    const c = (bar.o + bar.h + bar.l + bar.c) / 4;
    const o = Number.isNaN(this.prevOpen) ? (bar.o + bar.c) / 2 : (this.prevOpen + this.prevClose) / 2;
    return { o, h: Math.max(bar.h, o, c), l: Math.min(bar.l, o, c), c };
  }

  clone(): HeikinAshi {
    const h = new HeikinAshi();
    h.prevOpen = this.prevOpen;
    h.prevClose = this.prevClose;
    return h;
  }
}
