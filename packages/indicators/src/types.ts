/** A normalized OHLCV bar. `t` is the bar open time in epoch milliseconds (UTC). */
export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  /** True once the exchange bucket is final. Forming bars are re-sent on every tick. */
  closed: boolean;
  /**
   * Volume bought by takers (market buys), in the same units as `v`. Absent when the venue does not report it.
   * Never estimated: volume delta and CVD are unavailable without it.
   */
  bv?: number;
}

/**
 * A streaming indicator.
 *
 * - `next(x)` consumes a *closed* input and advances state. O(1).
 * - `peek(x)` returns the value the indicator would have if `x` were the next
 *   closed input, without changing state. O(1). This is how the forming candle
 *   is evaluated on every tick without recomputing history.
 * - `clone()` returns an independent copy of the current state (used to roll
 *   back one bar when the venue corrects the last closed candle).
 *
 * Both methods return `null` during warm-up.
 */
export interface Streaming<TIn, TOut> {
  next(input: TIn): TOut | null;
  peek(input: TIn): TOut | null;
  clone(): Streaming<TIn, TOut>;
}

export function assertPeriod(name: string, period: number, min = 1): void {
  if (!Number.isInteger(period) || period < min) {
    throw new RangeError(`${name}: period must be an integer >= ${min}, got ${period}`);
  }
}
