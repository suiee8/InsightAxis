/** Fixed-size ring of latency samples with percentile queries. */
export class LatencyStats {
  private readonly buf: Float64Array;
  private n = 0;
  private idx = 0;
  total = 0;

  constructor(size = 1024) {
    this.buf = new Float64Array(size);
  }

  add(ms: number): void {
    if (!Number.isFinite(ms)) return;
    this.buf[this.idx] = ms;
    this.idx = (this.idx + 1) % this.buf.length;
    this.n = Math.min(this.n + 1, this.buf.length);
    this.total++;
  }

  get count(): number {
    return this.n;
  }

  /** Nearest-rank percentile over the window, q in [0, 1]. */
  percentile(q: number): number | null {
    if (this.n === 0) return null;
    const s = Array.from(this.buf.subarray(0, this.n)).sort((a, b) => a - b);
    const rank = Math.min(this.n - 1, Math.max(0, Math.ceil(q * this.n) - 1));
    return s[rank] as number;
  }

  reset(): void {
    this.n = 0;
    this.idx = 0;
    this.total = 0;
  }
}
