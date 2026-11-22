import { assertPeriod, type Streaming } from "./types";

/**
 * Exponential moving average, TA-Lib compatible: seeded with the SMA of the
 * first `period` inputs, then `ema += k * (x - ema)` with k = 2 / (period + 1).
 */
export class Ema implements Streaming<number, number> {
  readonly period: number;
  readonly k: number;
  private value = Number.NaN;
  private count = 0;
  private seedSum = 0;

  constructor(period: number, k?: number) {
    assertPeriod("EMA", period);
    this.period = period;
    this.k = k ?? 2 / (period + 1);
  }

  /** An EMA that is already warm, starting from `seed` (used by MACD's TA-Lib alignment). */
  static seeded(period: number, seed: number): Ema {
    const e = new Ema(period);
    e.value = seed;
    e.count = period;
    return e;
  }

  get current(): number | null {
    return this.count >= this.period ? this.value : null;
  }

  next(x: number): number | null {
    this.count++;
    if (this.count < this.period) {
      this.seedSum += x;
      return null;
    }
    if (this.count === this.period) {
      this.seedSum += x;
      this.value = this.seedSum / this.period;
      return this.value;
    }
    this.value += this.k * (x - this.value);
    return this.value;
  }

  peek(x: number): number | null {
    const c = this.count + 1;
    if (c < this.period) return null;
    if (c === this.period) return (this.seedSum + x) / this.period;
    return this.value + this.k * (x - this.value);
  }

  clone(): Ema {
    const e = new Ema(this.period, this.k);
    e.value = this.value;
    e.count = this.count;
    e.seedSum = this.seedSum;
    return e;
  }
}

/**
 * Simple moving average (TA-Lib SMA). Running sum with an exact re-sum every 1024 commits so
 * floating-point drift stays bounded on 100k+ bar histories.
 */
export class Sma implements Streaming<number, number> {
  readonly period: number;
  private readonly buf: Float64Array;
  private idx = 0;
  private count = 0;
  private sum = 0;
  private sinceExact = 0;

  constructor(period: number) {
    assertPeriod("SMA", period);
    this.period = period;
    this.buf = new Float64Array(period);
  }

  next(x: number): number | null {
    const n = this.period;
    if (this.count < n) {
      this.buf[this.idx] = x;
      this.idx = (this.idx + 1) % n;
      this.count++;
      this.sum += x;
      return this.count === n ? this.sum / n : null;
    }
    this.sum += x - (this.buf[this.idx] as number);
    this.buf[this.idx] = x;
    this.idx = (this.idx + 1) % n;
    if (++this.sinceExact >= 1024) {
      let s = 0;
      for (let i = 0; i < n; i++) s += this.buf[i] as number;
      this.sum = s;
      this.sinceExact = 0;
    }
    return this.sum / n;
  }

  peek(x: number): number | null {
    const n = this.period;
    if (this.count + 1 < n) return null;
    if (this.count < n) return (this.sum + x) / n;
    return (this.sum - (this.buf[this.idx] as number) + x) / n;
  }

  clone(): Sma {
    const s = new Sma(this.period);
    s.buf.set(this.buf);
    s.idx = this.idx;
    s.count = this.count;
    s.sum = this.sum;
    s.sinceExact = this.sinceExact;
    return s;
  }
}

/**
 * Linearly weighted moving average, TA-Lib compatible (weights 1..n, newest = n).
 * Running sums give O(1) next/peek; sums are re-derived from the window every
 * 1024 commits so floating-point drift stays bounded on 100k+ bar histories.
 */
export class Wma implements Streaming<number, number> {
  readonly period: number;
  private readonly buf: Float64Array;
  private readonly divisor: number;
  private idx = 0;
  private count = 0;
  private sum = 0;
  private wsum = 0;
  private sinceExact = 0;

  constructor(period: number) {
    assertPeriod("WMA", period);
    this.period = period;
    this.buf = new Float64Array(period);
    this.divisor = (period * (period + 1)) / 2;
  }

  next(x: number): number | null {
    const n = this.period;
    if (this.count < n) {
      this.buf[this.idx] = x;
      this.idx = (this.idx + 1) % n;
      this.count++;
      this.sum += x;
      this.wsum += this.count * x;
      return this.count === n ? this.wsum / this.divisor : null;
    }
    const oldest = this.buf[this.idx] as number;
    this.wsum = this.wsum - this.sum + n * x;
    this.sum = this.sum - oldest + x;
    this.buf[this.idx] = x;
    this.idx = (this.idx + 1) % n;
    if (++this.sinceExact >= 1024) this.resync();
    return this.wsum / this.divisor;
  }

  peek(x: number): number | null {
    const n = this.period;
    if (this.count < n) {
      if (this.count + 1 < n) return null;
      return (this.wsum + n * x) / this.divisor;
    }
    return (this.wsum - this.sum + n * x) / this.divisor;
  }

  clone(): Wma {
    const w = new Wma(this.period);
    w.buf.set(this.buf);
    w.idx = this.idx;
    w.count = this.count;
    w.sum = this.sum;
    w.wsum = this.wsum;
    w.sinceExact = this.sinceExact;
    return w;
  }

  private resync(): void {
    const n = this.period;
    let sum = 0;
    let wsum = 0;
    for (let j = 0; j < n; j++) {
      const v = this.buf[(this.idx + j) % n] as number; // oldest first
      sum += v;
      wsum += (j + 1) * v;
    }
    this.sum = sum;
    this.wsum = wsum;
    this.sinceExact = 0;
  }
}

/** Fixed-size window of the most recent inputs, oldest first on read. Shared by the filters below. */
export class Window {
  private readonly buf: Float64Array;
  private idx = 0;
  count = 0;

  constructor(readonly size: number) {
    this.buf = new Float64Array(size);
  }

  push(x: number): void {
    this.buf[this.idx] = x;
    this.idx = (this.idx + 1) % this.size;
    if (this.count < this.size) this.count++;
  }

  /** k = 0 is the newest value, k = size - 1 the oldest (when full). */
  back(k: number): number {
    return this.buf[(this.idx - 1 - k + this.size * 2) % this.size] as number;
  }

  clone(): Window {
    const w = new Window(this.size);
    w.buf.set(this.buf);
    w.idx = this.idx;
    w.count = this.count;
    return w;
  }
}
