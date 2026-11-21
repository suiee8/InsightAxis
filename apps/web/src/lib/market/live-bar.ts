import type { Bar } from "./types";

/** One Binance aggregate trade (only the fields the assembler needs). */
export interface Trade {
  p: number;
  q: number;
  /** First and last underlying trade id covered by this aggregate. */
  f: number;
  l: number;
  /** Trade time, epoch ms. */
  T: number;
}

/** One Binance kline update. `L` is the last trade id included (-1 when the bucket has no trades). */
export interface Kline {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  x: boolean;
  L: number;
}

export type BarEvent =
  | { kind: "forming"; bar: Bar }
  | { kind: "close"; bar: Bar; final: boolean }
  | { kind: "amend"; bar: Bar }
  | { kind: "resync"; reason: string };

/** Above this many missing buckets we reload history instead of synthesizing bars. */
const MAX_GAP_BARS = 300;

/**
 * Builds the forming bar from two exchange streams:
 *
 * - aggTrades arrive in real time and move close/high/low/volume immediately;
 * - klines arrive about every 2 s and are authoritative up to their last trade id `L`.
 *
 * forming = latest kline (the "base") + every trade in the bucket with id > base cut.
 * Trades the kline already covers are dropped, so volume is never double counted.
 * When the first trade of a new bucket arrives the previous bar is closed
 * provisionally; the kline with `x = true` then confirms it or emits an `amend`.
 */
export class LiveBarAssembler {
  readonly tfMs: number;
  private forming: Bar | null = null;
  private base: Bar | null = null;
  /** Trades with id <= baseCut are already included in `base`. */
  private baseCut = -1;
  /** Trades with id <= klineCut are covered by the latest kline and can be discarded. */
  private klineCut = -1;
  /** Trades in the forming bucket newer than the latest kline. */
  private trades: Trade[] = [];
  private lastClosed: Bar | null = null;
  private lastClosedFinal = false;

  constructor(tfMs: number) {
    this.tfMs = tfMs;
  }

  get formingBar(): Bar | null {
    return this.forming ? { ...this.forming } : null;
  }

  get lastClosedBar(): Bar | null {
    return this.lastClosed ? { ...this.lastClosed } : null;
  }

  bucket(ts: number): number {
    return ts - (ts % this.tfMs);
  }

  /**
   * Seed from REST history (ascending; the last bar may be forming).
   * `cutTradeId` is the highest trade id received before the history response,
   * an estimate of what the REST snapshot already contains.
   */
  seed(bars: readonly Bar[], cutTradeId: number): void {
    this.forming = null;
    this.base = null;
    this.baseCut = -1;
    this.klineCut = -1;
    this.trades = [];
    this.lastClosed = null;
    this.lastClosedFinal = false;
    const last = bars.at(-1);
    if (!last) return;
    if (!last.closed) {
      this.forming = { ...last };
      this.base = { ...last };
      this.baseCut = cutTradeId;
      const prev = bars.at(-2);
      if (prev) this.setLastClosed(prev, true);
    } else {
      this.setLastClosed(last, true);
    }
  }

  onTrade(tr: Trade): BarEvent[] {
    const b = this.bucket(tr.T);
    if (this.forming && b === this.forming.t) {
      if (tr.l <= this.klineCut) return [];
      this.trades.push(tr);
      if (tr.l <= this.baseCut) return [];
      applyTrade(this.forming, tr);
      return [{ kind: "forming", bar: { ...this.forming } }];
    }
    if (!this.isAfterCurrent(b)) return []; // late trade for an older bucket; klines settle it
    const out = this.rollTo(b);
    if (out.at(-1)?.kind === "resync") return out;
    this.forming = { t: b, o: tr.p, h: tr.p, l: tr.p, c: tr.p, v: tr.q, closed: false };
    this.base = null;
    this.baseCut = -1;
    this.klineCut = -1;
    this.trades = [tr];
    out.push({ kind: "forming", bar: { ...this.forming } });
    return out;
  }

  onKline(k: Kline): BarEvent[] {
    if (this.forming && k.t === this.forming.t) {
      if (k.x) return [this.finalize(k)];
      this.rebase(k);
      return [{ kind: "forming", bar: { ...(this.forming as Bar) } }];
    }
    if (this.lastClosed && k.t === this.lastClosed.t && (!this.forming || k.t < this.forming.t)) {
      if (!k.x || this.lastClosedFinal) return [];
      const fin = klineBar(k, true);
      const changed = !sameBar(fin, this.lastClosed);
      this.setLastClosed(fin, true);
      return changed ? [{ kind: "amend", bar: { ...fin } }] : [];
    }
    if (!this.isAfterCurrent(k.t)) return [];
    const out = this.rollTo(k.t);
    if (out.at(-1)?.kind === "resync") return out;
    this.forming = klineBar(k, false);
    this.trades = [];
    if (k.x) {
      out.push(this.finalize(k));
      return out;
    }
    this.base = klineBar(k, false);
    this.baseCut = k.L;
    this.klineCut = k.L;
    out.push({ kind: "forming", bar: { ...this.forming } });
    return out;
  }

  private isAfterCurrent(t: number): boolean {
    const cur = this.forming?.t ?? this.lastClosed?.t ?? Number.NEGATIVE_INFINITY;
    return t > cur;
  }

  private setLastClosed(bar: Bar, final: boolean): void {
    this.lastClosed = { ...bar, closed: true };
    this.lastClosedFinal = final;
  }

  private finalize(k: Kline): BarEvent {
    const fin = klineBar(k, true);
    this.forming = null;
    this.base = null;
    this.baseCut = -1;
    this.klineCut = -1;
    this.trades = [];
    this.setLastClosed(fin, true);
    return { kind: "close", bar: { ...fin }, final: true };
  }

  private rebase(k: Kline): void {
    this.base = klineBar(k, false);
    this.baseCut = k.L;
    this.klineCut = k.L;
    this.trades = this.trades.filter((t) => t.l > k.L);
    const f = { ...this.base };
    for (const t of this.trades) applyTrade(f, t);
    this.forming = f;
  }

  /** Close the forming bar provisionally and fill empty buckets up to (excluding) `t`. */
  private rollTo(t: number): BarEvent[] {
    const out: BarEvent[] = [];
    let prev: Bar | null = null;
    if (this.forming) {
      this.setLastClosed(this.forming, false);
      prev = this.lastClosed as Bar;
      out.push({ kind: "close", bar: { ...prev }, final: false });
      this.forming = null;
    } else if (this.lastClosed) {
      prev = this.lastClosed;
    }
    if (!prev) return out;
    const missing = (t - prev.t) / this.tfMs - 1;
    if (missing > MAX_GAP_BARS) {
      out.push({ kind: "resync", reason: `${missing} buckets missing` });
      return out;
    }
    // Binance publishes buckets without trades as flat, zero-volume bars.
    for (let g = prev.t + this.tfMs; g < t; g += this.tfMs) {
      const flat: Bar = { t: g, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0, closed: true };
      this.setLastClosed(flat, false);
      out.push({ kind: "close", bar: { ...flat }, final: false });
    }
    return out;
  }
}

function applyTrade(bar: Bar, tr: Trade): void {
  if (tr.p > bar.h) bar.h = tr.p;
  if (tr.p < bar.l) bar.l = tr.p;
  bar.c = tr.p;
  bar.v += tr.q;
}

function klineBar(k: Kline, closed: boolean): Bar {
  return { t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v, closed };
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));
}

function sameBar(a: Bar, b: Bar): boolean {
  return a.t === b.t && near(a.o, b.o) && near(a.h, b.h) && near(a.l, b.l) && near(a.c, b.c) && near(a.v, b.v);
}
