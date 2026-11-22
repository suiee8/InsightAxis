import { Ema, Window } from "./ma";
import { assertPeriod, type Bar, type Streaming } from "./types";

export const trueRange = (bar: Bar, prevClose: number): number =>
  Math.max(bar.h - bar.l, Math.abs(bar.h - prevClose), Math.abs(bar.l - prevClose));

/**
 * Average true range, TA-Lib compatible: the first value (at input index `period`) is the mean of
 * the first `period` true ranges (TR starts at the second bar); then Wilder smoothing.
 */
export class Atr implements Streaming<Bar, number> {
  private prevClose = Number.NaN;
  private trCount = 0;
  private trSum = 0;
  private atr = Number.NaN;
  /** True range of the most recently committed bar (NaN before the second bar). */
  lastTr = Number.NaN;

  constructor(readonly period = 14) {
    assertPeriod("ATR", period);
  }

  next(bar: Bar): number | null {
    if (Number.isNaN(this.prevClose)) {
      this.prevClose = bar.c;
      return null;
    }
    const tr = trueRange(bar, this.prevClose);
    this.prevClose = bar.c;
    this.lastTr = tr;
    this.trCount++;
    if (this.trCount < this.period) {
      this.trSum += tr;
      return null;
    }
    if (this.trCount === this.period) {
      this.atr = (this.trSum + tr) / this.period;
      return this.atr;
    }
    this.atr = (this.atr * (this.period - 1) + tr) / this.period;
    return this.atr;
  }

  peek(bar: Bar): number | null {
    if (Number.isNaN(this.prevClose)) return null;
    const tr = trueRange(bar, this.prevClose);
    const c = this.trCount + 1;
    if (c < this.period) return null;
    if (c === this.period) return (this.trSum + tr) / this.period;
    return (this.atr * (this.period - 1) + tr) / this.period;
  }

  clone(): Atr {
    const a = new Atr(this.period);
    a.prevClose = this.prevClose;
    a.trCount = this.trCount;
    a.trSum = this.trSum;
    a.atr = this.atr;
    a.lastTr = this.lastTr;
    return a;
  }
}

export interface BandValue {
  mid: number;
  upper: number;
  lower: number;
}

/** Keltner channel: EMA(close) +/- mult * ATR. */
export class Keltner implements Streaming<Bar, BandValue> {
  private ema: Ema;
  private atr: Atr;

  constructor(
    readonly emaPeriod = 20,
    readonly atrPeriod = 10,
    readonly mult = 2,
  ) {
    this.ema = new Ema(emaPeriod);
    this.atr = new Atr(atrPeriod);
  }

  next(bar: Bar): BandValue | null {
    return this.band(this.ema.next(bar.c), this.atr.next(bar));
  }

  peek(bar: Bar): BandValue | null {
    return this.band(this.ema.peek(bar.c), this.atr.peek(bar));
  }

  clone(): Keltner {
    const k = new Keltner(this.emaPeriod, this.atrPeriod, this.mult);
    k.ema = this.ema.clone();
    k.atr = this.atr.clone();
    return k;
  }

  private band(m: number | null, a: number | null): BandValue | null {
    if (m === null || a === null) return null;
    return { mid: m, upper: m + this.mult * a, lower: m - this.mult * a };
  }
}

/** Sliding-window minimum with amortized O(1) push (monotonic deque). */
class RollingMin {
  private vals: number[] = [];
  private idxs: number[] = [];
  private head = 0;
  private n = 0;

  constructor(readonly size: number) {}

  /** Minimum of the stored values; +Infinity when empty. */
  get min(): number {
    return this.head < this.vals.length ? (this.vals[this.head] as number) : Number.POSITIVE_INFINITY;
  }

  push(x: number): void {
    const i = this.n++;
    while (this.vals.length > this.head && (this.vals.at(-1) as number) >= x) {
      this.vals.pop();
      this.idxs.pop();
    }
    this.vals.push(x);
    this.idxs.push(i);
    while ((this.idxs[this.head] as number) <= i - this.size) this.head++;
    if (this.head > 1024) {
      this.vals = this.vals.slice(this.head);
      this.idxs = this.idxs.slice(this.head);
      this.head = 0;
    }
  }

  clone(): RollingMin {
    const r = new RollingMin(this.size);
    r.vals = this.vals.slice(this.head);
    r.idxs = this.idxs.slice(this.head);
    r.n = this.n;
    return r;
  }
}

export interface BollingerValue extends BandValue {
  /** (close - lower) / (upper - lower). 0 at the lower band, 1 at the upper band. */
  pctB: number;
  /** (upper - lower) / mid. */
  bandwidth: number;
  /** 1 when bandwidth is the lowest of the last `squeezeLookback` bars (including this one). */
  squeeze: 0 | 1;
}

/**
 * Bollinger bands (TA-Lib BBANDS, population standard deviation) with %B, bandwidth and a
 * bandwidth-squeeze flag. Sums are taken around the first input so prices near 60,000 do not
 * lose precision in the variance, and re-summed every 1024 commits.
 */
export class Bollinger implements Streaming<number, BollingerValue> {
  private readonly buf: Float64Array;
  private idx = 0;
  private count = 0;
  private ref = Number.NaN;
  private s = 0;
  private sq = 0;
  private sinceExact = 0;
  private bw: RollingMin;

  constructor(
    readonly period = 20,
    readonly mult = 2,
    readonly squeezeLookback = 120,
  ) {
    assertPeriod("Bollinger", period, 2);
    assertPeriod("Bollinger squeeze lookback", squeezeLookback, 2);
    this.buf = new Float64Array(period);
    this.bw = new RollingMin(squeezeLookback - 1);
  }

  next(x: number): BollingerValue | null {
    if (Number.isNaN(this.ref)) this.ref = x;
    const d = x - this.ref;
    const n = this.period;
    if (this.count < n) {
      this.buf[this.idx] = d;
      this.count++;
      this.s += d;
      this.sq += d * d;
    } else {
      const old = this.buf[this.idx] as number;
      this.s += d - old;
      this.sq += d * d - old * old;
      this.buf[this.idx] = d;
    }
    this.idx = (this.idx + 1) % n;
    if (this.count === n && ++this.sinceExact >= 1024) this.resync();
    if (this.count < n) return null;
    const v = this.value(this.s, this.sq, x);
    this.bw.push(v.bandwidth);
    return v;
  }

  peek(x: number): BollingerValue | null {
    const n = this.period;
    if (this.count + 1 < n) return null;
    const d = x - (Number.isNaN(this.ref) ? x : this.ref);
    let s: number;
    let sq: number;
    if (this.count < n) {
      s = this.s + d;
      sq = this.sq + d * d;
    } else {
      const old = this.buf[this.idx] as number;
      s = this.s + (d - old);
      sq = this.sq + (d * d - old * old);
    }
    return this.value(s, sq, x, this.bw.min);
  }

  clone(): Bollinger {
    const b = new Bollinger(this.period, this.mult, this.squeezeLookback);
    b.buf.set(this.buf);
    b.idx = this.idx;
    b.count = this.count;
    b.ref = this.ref;
    b.s = this.s;
    b.sq = this.sq;
    b.sinceExact = this.sinceExact;
    b.bw = this.bw.clone();
    return b;
  }

  /** `priorMin` is the minimum bandwidth of the previous bars; omitted on commit (read before push). */
  private value(s: number, sq: number, x: number, priorMin?: number): BollingerValue {
    const n = this.period;
    const meanD = s / n;
    const variance = Math.max(0, sq / n - meanD * meanD);
    const sd = Math.sqrt(variance);
    const mid = this.ref + meanD;
    const upper = mid + this.mult * sd;
    const lower = mid - this.mult * sd;
    const width = upper - lower;
    const bandwidth = mid !== 0 ? width / mid : Number.NaN;
    const prior = priorMin ?? this.bw.min;
    return {
      mid,
      upper,
      lower,
      pctB: width === 0 ? 0.5 : (x - lower) / width,
      bandwidth,
      squeeze: Number.isFinite(prior) && bandwidth <= prior ? 1 : 0,
    };
  }

  private resync(): void {
    let s = 0;
    let sq = 0;
    for (let i = 0; i < this.period; i++) {
      const v = this.buf[i] as number;
      s += v;
      sq += v * v;
    }
    this.s = s;
    this.sq = sq;
    this.sinceExact = 0;
  }
}

export interface AdxValue {
  adx: number | null;
  plusDi: number;
  minusDi: number;
}

/**
 * ADX with +DI / -DI, TA-Lib compatible. TA-Lib smooths directional movement and true range by
 * summing the first `period - 1` values and then `s = s - s / period + x`; DI is available from
 * input index `period`, ADX (the mean of the first `period` DX values, then Wilder) from
 * `2 * period - 1`.
 */
export class Adx implements Streaming<Bar, AdxValue> {
  private prev: Bar | null = null;
  private k = 0; // number of (DM, TR) samples consumed
  private pDm = 0;
  private mDm = 0;
  private tr = 0;
  private dxCount = 0;
  private dxSum = 0;
  private adx = Number.NaN;

  constructor(readonly period = 14) {
    assertPeriod("ADX", period, 2);
  }

  next(bar: Bar): AdxValue | null {
    const r = this.step(bar);
    this.prev = bar;
    if (r === null) return null;
    this.k = r.k;
    this.pDm = r.pDm;
    this.mDm = r.mDm;
    this.tr = r.tr;
    this.dxCount = r.dxCount;
    this.dxSum = r.dxSum;
    this.adx = r.adxState;
    return r.out;
  }

  peek(bar: Bar): AdxValue | null {
    return this.step(bar)?.out ?? null;
  }

  clone(): Adx {
    const a = new Adx(this.period);
    a.prev = this.prev;
    a.k = this.k;
    a.pDm = this.pDm;
    a.mDm = this.mDm;
    a.tr = this.tr;
    a.dxCount = this.dxCount;
    a.dxSum = this.dxSum;
    a.adx = this.adx;
    return a;
  }

  private step(bar: Bar) {
    const p = this.prev;
    if (p === null) return null;
    const n = this.period;
    const up = bar.h - p.h;
    const down = p.l - bar.l;
    const dmP = up > down && up > 0 ? up : 0;
    const dmM = down > up && down > 0 ? down : 0;
    const tr = trueRange(bar, p.c);
    const k = this.k + 1;
    let pDm = this.pDm;
    let mDm = this.mDm;
    let trS = this.tr;
    if (k < n) {
      pDm += dmP;
      mDm += dmM;
      trS += tr;
    } else {
      pDm = pDm - pDm / n + dmP;
      mDm = mDm - mDm / n + dmM;
      trS = trS - trS / n + tr;
    }
    const state = { k, pDm, mDm, tr: trS, dxCount: this.dxCount, dxSum: this.dxSum, adxState: this.adx };
    if (k < n) return { ...state, out: null };
    const plusDi = trS === 0 ? 0 : (100 * pDm) / trS;
    const minusDi = trS === 0 ? 0 : (100 * mDm) / trS;
    const sum = plusDi + minusDi;
    const dx = sum === 0 ? 0 : (100 * Math.abs(plusDi - minusDi)) / sum;
    let adx: number | null = null;
    if (state.dxCount + 1 < n) {
      state.dxSum += dx;
      state.dxCount++;
    } else if (state.dxCount + 1 === n) {
      state.dxSum += dx;
      state.dxCount++;
      state.adxState = state.dxSum / n;
      adx = state.adxState;
    } else {
      state.adxState = (state.adxState * (n - 1) + dx) / n;
      adx = state.adxState;
    }
    return { ...state, out: { adx, plusDi, minusDi } };
  }
}

export interface SupertrendValue {
  /** Line value when the trend is up (the lower band), else NaN. */
  up: number;
  /** Line value when the trend is down (the upper band), else NaN. */
  down: number;
  /** +1 up, -1 down. */
  dir: 1 | -1;
}

/**
 * Supertrend: ATR bands around the bar midpoint that only ratchet in the trend's direction and
 * flip when a close crosses the opposite band. Closed bars never change; the forming bar's band
 * and direction can move until it closes.
 */
export class Supertrend implements Streaming<Bar, SupertrendValue> {
  private atr: Atr;
  private prevClose = Number.NaN;
  private upper = Number.NaN;
  private lower = Number.NaN;
  private dir: 1 | -1 = 1;

  constructor(
    readonly period = 10,
    readonly mult = 3,
  ) {
    this.atr = new Atr(period);
  }

  next(bar: Bar): SupertrendValue | null {
    const a = this.atr.next(bar);
    const r = this.compute(bar, a);
    this.prevClose = bar.c;
    if (r === null) return null;
    this.upper = r.upperBand;
    this.lower = r.lowerBand;
    this.dir = r.out.dir;
    return r.out;
  }

  peek(bar: Bar): SupertrendValue | null {
    return this.compute(bar, this.atr.peek(bar))?.out ?? null;
  }

  clone(): Supertrend {
    const s = new Supertrend(this.period, this.mult);
    s.atr = this.atr.clone();
    s.prevClose = this.prevClose;
    s.upper = this.upper;
    s.lower = this.lower;
    s.dir = this.dir;
    return s;
  }

  private compute(bar: Bar, atr: number | null) {
    if (atr === null) return null;
    const mid = (bar.h + bar.l) / 2;
    const basicUpper = mid + this.mult * atr;
    const basicLower = mid - this.mult * atr;
    let upperBand = basicUpper;
    let lowerBand = basicLower;
    let dir = this.dir;
    if (!Number.isNaN(this.upper)) {
      upperBand = basicUpper < this.upper || this.prevClose > this.upper ? basicUpper : this.upper;
      lowerBand = basicLower > this.lower || this.prevClose < this.lower ? basicLower : this.lower;
      if (dir === -1 && bar.c > upperBand) dir = 1;
      else if (dir === 1 && bar.c < lowerBand) dir = -1;
    }
    const out: SupertrendValue =
      dir === 1 ? { up: lowerBand, down: Number.NaN, dir } : { up: Number.NaN, down: upperBand, dir };
    return { out, upperBand, lowerBand };
  }
}

/** Keep `Window` re-exported for sibling modules that need a ring of recent values. */
export { Window };
