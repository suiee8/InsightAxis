import { Ema, Window } from "./ma";
import { assertPeriod, type Streaming } from "./types";

/**
 * Index of the Gaussian peak inside the window: floor(offset * (N - 1)). The authors' own code and TA-Lib
 * floor it (so ALMA(9, 0.85) peaks at 6, not 6.8); some charting packages do not.
 */
export const almaPeak = (period: number, offset: number): number => Math.floor(offset * (period - 1));

/**
 * Arnaud Legoux moving average: a Gaussian-weighted window whose peak sits at `offset` of the
 * way through it (0.85 = near the newest bar), so it smooths with little lag. O(period) per call.
 */
export class Alma implements Streaming<number, number> {
  readonly weights: Float64Array;
  private readonly norm: number;
  private win: Window;

  constructor(
    readonly period = 9,
    readonly offset = 0.85,
    readonly sigma = 6,
  ) {
    assertPeriod("ALMA", period);
    if (!(offset >= 0 && offset <= 1)) throw new RangeError("ALMA: offset must be in [0, 1]");
    if (!(sigma > 0)) throw new RangeError("ALMA: sigma must be > 0");
    const m = almaPeak(period, offset);
    const s = period / sigma;
    this.weights = new Float64Array(period);
    let sum = 0;
    for (let i = 0; i < period; i++) {
      const w = Math.exp(-((i - m) * (i - m)) / (2 * s * s));
      this.weights[i] = w; // index 0 = oldest bar in the window
      sum += w;
    }
    this.norm = sum;
    this.win = new Window(period);
  }

  next(x: number): number | null {
    this.win.push(x);
    return this.win.count < this.period ? null : this.dot(null);
  }

  peek(x: number): number | null {
    if (this.win.count + 1 < this.period) return null;
    return this.dot(x);
  }

  clone(): Alma {
    const a = new Alma(this.period, this.offset, this.sigma);
    a.win = this.win.clone();
    return a;
  }

  /** Weighted sum of the newest `period` values; `extra` stands in for a not-yet-committed newest bar. */
  private dot(extra: number | null): number {
    const n = this.period;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const back = n - 1 - i; // bars back from the newest
      const v = extra === null ? this.win.back(back) : back === 0 ? extra : this.win.back(back - 1);
      s += (this.weights[i] as number) * v;
    }
    return s / this.norm;
  }
}

/**
 * Kaufman adaptive moving average, TA-Lib compatible. The smoothing constant moves between the
 * fast and slow EMA constants with the efficiency ratio (net move / total path over `period` bars).
 * First value at input index `period`; it starts from the previous close, as TA-Lib does.
 */
export class Kama implements Streaming<number, number> {
  private readonly fastSc: number;
  private readonly slowSc: number;
  private closes: Window;
  private pathSum = 0;
  private prevKama = Number.NaN;
  private count = 0;

  constructor(
    readonly period = 10,
    readonly fast = 2,
    readonly slow = 30,
  ) {
    assertPeriod("KAMA", period);
    this.fastSc = 2 / (fast + 1);
    this.slowSc = 2 / (slow + 1);
    this.closes = new Window(period + 1);
  }

  next(x: number): number | null {
    const r = this.step(x);
    this.closes.push(x);
    this.count++;
    this.pathSum = r.pathSum;
    if (r.kama === null) return null;
    this.prevKama = r.kama;
    return r.kama;
  }

  peek(x: number): number | null {
    return this.step(x).kama;
  }

  clone(): Kama {
    const k = new Kama(this.period, this.fast, this.slow);
    k.closes = this.closes.clone();
    k.pathSum = this.pathSum;
    k.prevKama = this.prevKama;
    k.count = this.count;
    return k;
  }

  private step(x: number): { kama: number | null; pathSum: number } {
    const n = this.period;
    if (this.count === 0) return { kama: null, pathSum: 0 };
    const last = this.closes.back(0);
    let path = this.pathSum + Math.abs(x - last);
    if (this.count > n) path -= Math.abs(this.closes.back(n - 1) - this.closes.back(n)); // drop the oldest step
    if (this.count < n) return { kama: null, pathSum: path };
    const change = Math.abs(x - this.closes.back(n - 1));
    const er = path === 0 || path <= change ? 1 : change / path;
    const sc = (er * (this.fastSc - this.slowSc) + this.slowSc) ** 2;
    const prev = Number.isNaN(this.prevKama) ? last : this.prevKama;
    return { kama: prev + sc * (x - prev), pathSum: path };
  }
}

/**
 * Zero-lag EMA: an EMA of `2x - x[lag]`, with lag = floor((period - 1) / 2), which removes the
 * lag of a linear trend. It overshoots after sharp reversals; the lag label says so.
 */
export class Zlema implements Streaming<number, number> {
  readonly lag: number;
  private ema: Ema;
  private win: Window;

  constructor(readonly period = 21) {
    assertPeriod("ZLEMA", period, 2);
    this.lag = Math.floor((period - 1) / 2);
    this.ema = new Ema(period);
    this.win = new Window(this.lag + 1);
  }

  next(x: number): number | null {
    const z = this.z(x);
    this.win.push(x);
    return z === null ? null : this.ema.next(z);
  }

  peek(x: number): number | null {
    const z = this.z(x);
    return z === null ? null : this.ema.peek(z);
  }

  clone(): Zlema {
    const z = new Zlema(this.period);
    z.ema = this.ema.clone();
    z.win = this.win.clone();
    return z;
  }

  private z(x: number): number | null {
    if (this.win.count < this.lag) return null; // needs x[t - lag]
    return 2 * x - (this.lag === 0 ? x : this.win.back(this.lag - 1));
  }
}

/** Tillson T3 (TA-Lib T3): six chained EMAs combined with volume factor `v`. */
export class T3 implements Streaming<number, number> {
  private stages: Ema[];
  private readonly c: [number, number, number, number];

  constructor(
    readonly period = 5,
    readonly vfactor = 0.7,
  ) {
    assertPeriod("T3", period);
    this.stages = Array.from({ length: 6 }, () => new Ema(period));
    const v = vfactor;
    this.c = [-(v ** 3), 3 * v * v + 3 * v ** 3, -6 * v * v - 3 * v - 3 * v ** 3, 1 + 3 * v + v ** 3 + 3 * v * v];
  }

  next(x: number): number | null {
    let v: number | null = x;
    const out: (number | null)[] = [];
    for (const s of this.stages) {
      v = v === null ? null : s.next(v);
      out.push(v);
    }
    return this.combine(out);
  }

  peek(x: number): number | null {
    let v: number | null = x;
    const out: (number | null)[] = [];
    for (const s of this.stages) {
      v = v === null ? null : s.peek(v);
      out.push(v);
    }
    return this.combine(out);
  }

  clone(): T3 {
    const t = new T3(this.period, this.vfactor);
    t.stages = this.stages.map((s) => s.clone());
    return t;
  }

  private combine(e: (number | null)[]): number | null {
    const [e3, e4, e5, e6] = [e[2], e[3], e[4], e[5]];
    if (e3 == null || e4 == null || e5 == null || e6 == null) return null;
    return this.c[0] * e6 + this.c[1] * e5 + this.c[2] * e4 + this.c[3] * e3;
  }
}
