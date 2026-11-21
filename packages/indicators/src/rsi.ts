import { assertPeriod, type Streaming } from "./types";

/**
 * Wilder RSI, TA-Lib compatible: the first value appears after `period` price
 * changes and is seeded with simple averages; afterwards
 * avg = (avg * (n - 1) + x) / n. When average gain and loss are both zero the
 * value is 0, matching TA-Lib.
 */
export class Rsi implements Streaming<number, number> {
  readonly period: number;
  private prev = Number.NaN;
  private changes = 0;
  private avgGain = 0;
  private avgLoss = 0;

  constructor(period: number) {
    assertPeriod("RSI", period, 2);
    this.period = period;
  }

  next(close: number): number | null {
    const r = this.step(close);
    this.prev = close;
    if (r === undefined) return null;
    this.changes = r.changes;
    this.avgGain = r.gain;
    this.avgLoss = r.loss;
    return r.changes >= this.period ? toRsi(r.gain, r.loss) : null;
  }

  peek(close: number): number | null {
    const r = this.step(close);
    if (r === undefined || r.changes < this.period) return null;
    return toRsi(r.gain, r.loss);
  }

  clone(): Rsi {
    const c = new Rsi(this.period);
    c.prev = this.prev;
    c.changes = this.changes;
    c.avgGain = this.avgGain;
    c.avgLoss = this.avgLoss;
    return c;
  }

  /** Pure transition (no mutation); `undefined` means there is no previous close yet. */
  private step(close: number): { changes: number; gain: number; loss: number } | undefined {
    if (Number.isNaN(this.prev)) return undefined;
    const d = close - this.prev;
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    const n = this.period;
    const changes = this.changes + 1;
    if (changes < n) {
      // Accumulate raw sums during warm-up (stored in avg* until seeding).
      return { changes, gain: this.avgGain + g, loss: this.avgLoss + l };
    }
    if (changes === n) {
      return { changes, gain: (this.avgGain + g) / n, loss: (this.avgLoss + l) / n };
    }
    return {
      changes,
      gain: (this.avgGain * (n - 1) + g) / n,
      loss: (this.avgLoss * (n - 1) + l) / n,
    };
  }
}

function toRsi(gain: number, loss: number): number {
  const t = gain + loss;
  return t === 0 ? 0 : (100 * gain) / t;
}
