import { Rsi } from "./rsi";
import { assertPeriod, type Bar, type Streaming } from "./types";

/** On-balance volume, TA-Lib compatible: starts at the first bar's volume, then +/- volume with the close's direction. */
export class Obv implements Streaming<Bar, number> {
  private prevClose = Number.NaN;
  private value = 0;

  next(bar: Bar): number {
    this.value = this.calc(bar);
    this.prevClose = bar.c;
    return this.value;
  }

  peek(bar: Bar): number {
    return this.calc(bar);
  }

  clone(): Obv {
    const o = new Obv();
    o.prevClose = this.prevClose;
    o.value = this.value;
    return o;
  }

  private calc(bar: Bar): number {
    if (Number.isNaN(this.prevClose)) return bar.v;
    if (bar.c > this.prevClose) return this.value + bar.v;
    if (bar.c < this.prevClose) return this.value - bar.v;
    return this.value;
  }
}

export type VwapMode =
  | { kind: "session"; /** Session length in ms; sessions start at multiples of it (UTC). Default: one UTC day. */ ms?: number }
  | { kind: "anchored"; /** Anchor bar open time, epoch ms. Bars before it produce no value. */ anchor: number };

/**
 * Volume-weighted average price on the typical price (high + low + close) / 3, cumulative from
 * the session start or from an anchor bar. Crypto sessions are UTC days; for securities a
 * session's own open would be needed, so use the anchored mode there.
 */
export class Vwap implements Streaming<Bar, number> {
  private session = Number.NaN;
  private pv = 0;
  private vol = 0;

  constructor(readonly mode: VwapMode = { kind: "session" }) {}

  next(bar: Bar): number | null {
    const r = this.calc(bar);
    if (r === null) return null;
    this.session = r.session;
    this.pv = r.pv;
    this.vol = r.vol;
    return r.value;
  }

  peek(bar: Bar): number | null {
    return this.calc(bar)?.value ?? null;
  }

  clone(): Vwap {
    const v = new Vwap(this.mode);
    v.session = this.session;
    v.pv = this.pv;
    v.vol = this.vol;
    return v;
  }

  private calc(bar: Bar): { session: number; pv: number; vol: number; value: number | null } | null {
    let session: number;
    if (this.mode.kind === "anchored") {
      if (bar.t < this.mode.anchor) return null;
      session = this.mode.anchor;
    } else {
      const ms = this.mode.ms ?? 86_400_000;
      session = Math.floor(bar.t / ms);
    }
    const fresh = session !== this.session;
    const pv = (fresh ? 0 : this.pv) + ((bar.h + bar.l + bar.c) / 3) * bar.v;
    const vol = (fresh ? 0 : this.vol) + bar.v;
    return { session, pv, vol, value: vol > 0 ? pv / vol : null };
  }
}

export interface DivergenceValue {
  /** +1 bullish regular divergence, -1 bearish, 0 none. Reported when the confirming bar closes. */
  signal: -1 | 0 | 1;
  /** Bars between the confirming bar and the second pivot (0 when there is no signal). */
  pivotBack: number;
}

interface Pivot {
  index: number;
  price: number;
  rsi: number;
}

/**
 * RSI divergence from confirmed price pivots. A bar is a pivot low (high) when its low (high) is
 * lower (higher) than the `left` bars before it and no higher (lower) than the `right` bars
 * after it. Pivots are only known `right` bars later, so signals appear at that later bar and
 * never move afterwards: closed-bar values do not repaint. The forming bar never carries a signal.
 *
 * Regular bullish: the new pivot low is lower than the previous one while RSI at the pivot is
 * higher. Regular bearish: the new pivot high is higher while RSI is lower. Pivots further apart
 * than `maxBars` are not compared.
 */
export class RsiDivergence implements Streaming<Bar, DivergenceValue> {
  private rsi: Rsi;
  private lows: number[] = [];
  private highs: number[] = [];
  private rsis: number[] = [];
  private index = -1;
  private lastLow: Pivot | null = null;
  private lastHigh: Pivot | null = null;
  readonly span: number;

  constructor(
    readonly rsiPeriod = 14,
    readonly left = 5,
    readonly right = 5,
    readonly maxBars = 60,
  ) {
    assertPeriod("RSI divergence left", left);
    assertPeriod("RSI divergence right", right);
    this.rsi = new Rsi(rsiPeriod);
    this.span = left + right + 1;
  }

  next(bar: Bar): DivergenceValue {
    this.index++;
    const r = this.rsi.next(bar.c);
    this.lows.push(bar.l);
    this.highs.push(bar.h);
    this.rsis.push(r ?? Number.NaN);
    const keep = this.span;
    if (this.lows.length > keep) {
      this.lows.shift();
      this.highs.shift();
      this.rsis.shift();
    }
    const none: DivergenceValue = { signal: 0, pivotBack: 0 };
    if (this.lows.length < keep) return none;
    const c = this.left; // candidate position inside the window
    const candIndex = this.index - this.right;
    const candRsi = this.rsis[c] as number;
    if (Number.isNaN(candRsi)) return none;
    let out = none;
    if (this.isPivot(this.lows, c, -1)) {
      const p: Pivot = { index: candIndex, price: this.lows[c] as number, rsi: candRsi };
      const prev = this.lastLow;
      if (prev && p.index - prev.index <= this.maxBars && p.price < prev.price && p.rsi > prev.rsi) {
        out = { signal: 1, pivotBack: this.right };
      }
      this.lastLow = p;
    }
    if (this.isPivot(this.highs, c, 1)) {
      const p: Pivot = { index: candIndex, price: this.highs[c] as number, rsi: candRsi };
      const prev = this.lastHigh;
      if (prev && p.index - prev.index <= this.maxBars && p.price > prev.price && p.rsi < prev.rsi && out.signal === 0) {
        out = { signal: -1, pivotBack: this.right };
      }
      this.lastHigh = p;
    }
    return out;
  }

  peek(): DivergenceValue {
    return { signal: 0, pivotBack: 0 };
  }

  clone(): RsiDivergence {
    const d = new RsiDivergence(this.rsiPeriod, this.left, this.right, this.maxBars);
    d.rsi = this.rsi.clone();
    d.lows = [...this.lows];
    d.highs = [...this.highs];
    d.rsis = [...this.rsis];
    d.index = this.index;
    d.lastLow = this.lastLow;
    d.lastHigh = this.lastHigh;
    return d;
  }

  /** dir -1: strict low (lower than the left side, not higher than the right); +1: the mirror. */
  private isPivot(v: number[], c: number, dir: -1 | 1): boolean {
    const x = v[c] as number;
    for (let i = 0; i < c; i++) if (dir === -1 ? (v[i] as number) <= x : (v[i] as number) >= x) return false;
    for (let i = c + 1; i < v.length; i++) if (dir === -1 ? (v[i] as number) < x : (v[i] as number) > x) return false;
    return true;
  }
}

/**
 * Volume delta of one bar: volume bought by takers minus volume sold by takers, `2 bv - v`.
 * It needs the venue's taker-buy volume (`bar.bv`); without it the value is null. It is never estimated
 * from price or candle direction.
 */
export class VolumeDelta implements Streaming<Bar, number> {
  next(bar: Bar): number | null {
    return this.calc(bar);
  }

  peek(bar: Bar): number | null {
    return this.calc(bar);
  }

  clone(): VolumeDelta {
    return new VolumeDelta();
  }

  private calc(bar: Bar): number | null {
    return bar.bv === undefined || !Number.isFinite(bar.bv) ? null : 2 * bar.bv - bar.v;
  }
}

/**
 * Cumulative volume delta, restarted at the start of each UTC session (default one day), like session VWAP, so the
 * number does not depend on how much history happens to be loaded. If one bar of a session has no buy/sell split,
 * the running total is unknown from there to the end of that session: the values are null, not a partial sum.
 */
export class Cvd implements Streaming<Bar, number> {
  private session = Number.NaN;
  private sum = 0;
  private broken = false;

  constructor(readonly sessionMs = 86_400_000) {}

  next(bar: Bar): number | null {
    const r = this.step(bar);
    this.session = r.session;
    this.sum = r.sum;
    this.broken = r.broken;
    return r.broken ? null : r.sum;
  }

  peek(bar: Bar): number | null {
    const r = this.step(bar);
    return r.broken ? null : r.sum;
  }

  clone(): Cvd {
    const c = new Cvd(this.sessionMs);
    c.session = this.session;
    c.sum = this.sum;
    c.broken = this.broken;
    return c;
  }

  private step(bar: Bar): { session: number; sum: number; broken: boolean } {
    const session = Math.floor(bar.t / this.sessionMs);
    const fresh = session !== this.session;
    const base = fresh ? 0 : this.sum;
    const wasBroken = fresh ? false : this.broken;
    if (wasBroken || bar.bv === undefined || !Number.isFinite(bar.bv)) return { session, sum: base, broken: true };
    return { session, sum: base + (2 * bar.bv - bar.v), broken: false };
  }
}