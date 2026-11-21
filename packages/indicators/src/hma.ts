import { Wma } from "./ma";
import { assertPeriod, type Streaming } from "./types";

/**
 * Hull moving average: WMA(2 * WMA(x, n/2) - WMA(x, n), sqrt(n)), with integer
 * floors on both derived periods (the common TradingView/Pine convention).
 */
export class Hma implements Streaming<number, number> {
  readonly period: number;
  private readonly half: Wma;
  private readonly full: Wma;
  private readonly smooth: Wma;

  constructor(period: number, parts?: { half: Wma; full: Wma; smooth: Wma }) {
    assertPeriod("HMA", period, 2);
    this.period = period;
    this.half = parts?.half ?? new Wma(Math.floor(period / 2));
    this.full = parts?.full ?? new Wma(period);
    this.smooth = parts?.smooth ?? new Wma(Math.floor(Math.sqrt(period)));
  }

  next(x: number): number | null {
    const a = this.half.next(x);
    const b = this.full.next(x);
    if (a === null || b === null) return null;
    return this.smooth.next(2 * a - b);
  }

  peek(x: number): number | null {
    const a = this.half.peek(x);
    const b = this.full.peek(x);
    if (a === null || b === null) return null;
    return this.smooth.peek(2 * a - b);
  }

  clone(): Hma {
    return new Hma(this.period, {
      half: this.half.clone(),
      full: this.full.clone(),
      smooth: this.smooth.clone(),
    });
  }
}
