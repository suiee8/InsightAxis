import { Ema } from "./ma";
import { assertPeriod, type Streaming } from "./types";

export interface MacdValue {
  macd: number;
  signal: number | null;
  hist: number | null;
  /** Change of the histogram from the previous closed bar (momentum acceleration). */
  slope: number | null;
}

/**
 * MACD with TA-Lib alignment: both EMAs start at bar `slow - 1`; the slow EMA is
 * seeded with the SMA of the first `slow` closes, the fast EMA with the SMA of
 * the `fast` closes ending at the same bar. The signal EMA is seeded with the
 * SMA of the first `signal` MACD values.
 */
export class Macd implements Streaming<number, MacdValue> {
  readonly fast: number;
  readonly slow: number;
  readonly signalPeriod: number;
  private warm: number[] = [];
  private fastEma: Ema | null = null;
  private slowEma: Ema | null = null;
  private signal: Ema;
  private prevHist = Number.NaN;

  constructor(fast = 12, slow = 26, signal = 9) {
    assertPeriod("MACD fast", fast, 2);
    assertPeriod("MACD slow", slow, 2);
    assertPeriod("MACD signal", signal, 1);
    // TA-Lib swaps the periods when slow < fast.
    this.fast = Math.min(fast, slow);
    this.slow = Math.max(fast, slow);
    this.signalPeriod = signal;
    this.signal = new Ema(signal);
  }

  next(x: number): MacdValue | null {
    let m: number;
    if (this.slowEma === null || this.fastEma === null) {
      this.warm.push(x);
      if (this.warm.length < this.slow) return null;
      this.slowEma = Ema.seeded(this.slow, mean(this.warm, 0));
      this.fastEma = Ema.seeded(this.fast, mean(this.warm, this.slow - this.fast));
      this.warm = [];
      m = (this.fastEma.current as number) - (this.slowEma.current as number);
    } else {
      m = (this.fastEma.next(x) as number) - (this.slowEma.next(x) as number);
    }
    const s = this.signal.next(m);
    const out = this.out(m, s);
    if (out.hist !== null) this.prevHist = out.hist;
    return out;
  }

  peek(x: number): MacdValue | null {
    let m: number;
    if (this.slowEma === null || this.fastEma === null) {
      if (this.warm.length + 1 < this.slow) return null;
      const all = [...this.warm, x];
      m = mean(all, this.slow - this.fast) - mean(all, 0);
    } else {
      m = (this.fastEma.peek(x) as number) - (this.slowEma.peek(x) as number);
    }
    return this.out(m, this.signal.peek(m));
  }

  clone(): Macd {
    const c = new Macd(this.fast, this.slow, this.signalPeriod);
    c.warm = [...this.warm];
    c.fastEma = this.fastEma?.clone() ?? null;
    c.slowEma = this.slowEma?.clone() ?? null;
    c.signal = this.signal.clone();
    c.prevHist = this.prevHist;
    return c;
  }

  private out(m: number, s: number | null): MacdValue {
    const hist = s === null ? null : m - s;
    return { macd: m, signal: s, hist, slope: hist === null || Number.isNaN(this.prevHist) ? null : hist - this.prevHist };
  }
}

function mean(values: readonly number[], from: number): number {
  let s = 0;
  for (let i = from; i < values.length; i++) s += values[i] as number;
  return s / (values.length - from);
}
