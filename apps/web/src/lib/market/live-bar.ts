import type { Bar } from "./types";

/**
 * One trade. `seq` orders trades within a venue and is compared with a kline's `cut`:
 * Binance uses the aggregate trade's last trade id, Bybit uses the trade time.
 */
export interface Trade {
  p: number;
  q: number;
  seq: number;
  /** Trade time, epoch ms. */
  T: number;
  /** True when the taker bought (aggressor was the buyer). Absent when the venue does not say. */
  buy?: boolean;
}

/**
 * One kline update. `cut` is the newest trade `seq` the kline already includes (Binance:
 * last trade id `L`; Bybit: last match time). `null` when the venue does not say, in which
 * case non-final klines are ignored and only the final one is used to confirm or amend.
 */
export interface Kline {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  x: boolean;
  cut: number | null;
  /** Taker-buy volume of the kline (Binance `V`). Absent when the venue does not report it. */
  bv?: number;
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
 * - trades arrive in real time and move close/high/low/volume immediately;
 * - klines (about every 1-2 s) are authoritative up to their `cut`.
 *
 * forming = latest kline (the "base") + every trade in the bucket with seq > cut.
 * Trades the kline already covers are dropped, so volume is never double counted.
 * When the first trade of a new bucket arrives the previous bar is closed
 * provisionally; the final kline then confirms it or emits an `amend`.
 */
export class LiveBarAssembler {
  readonly tfMs: number;
  /** False for venues that omit empty buckets (no synthetic flat bars). */
  readonly fillGaps: boolean;
  private forming: Bar | null = null;
  /** Trades with seq <= baseCut are already included in the forming bar's base. */
  private baseCut = -1;
  /** Trades with seq <= klineCut are covered by the latest kline and can be discarded. */
  private klineCut = -1;
  /** Trades in the forming bucket newer than the latest kline. */
  private trades: Trade[] = [];
  private base: Bar | null = null;
  private lastClosed: Bar | null = null;
  private lastClosedFinal = false;

  constructor(tfMs: number, opts: { fillGaps?: boolean } = {}) {
    this.tfMs = tfMs;
    this.fillGaps = opts.fillGaps ?? true;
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
   * Seed from REST history (ascending; the last bar may be forming). `cutSeq` is the highest
   * trade seq received before the history response, an estimate of what the snapshot holds.
   */
  seed(bars: readonly Bar[], cutSeq: number): void {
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
      // Buffered trades up to cutSeq are kept (not applied): a later kline may cover fewer.
      this.baseCut = cutSeq;
      const prev = bars.at(-2);
      if (prev) this.setLastClosed(prev, true);
    } else {
      this.setLastClosed(last, true);
    }
  }

  onTrade(tr: Trade): BarEvent[] {
    const b = this.bucket(tr.T);
    if (this.forming && b === this.forming.t) {
      if (tr.seq <= this.klineCut) return [];
      this.trades.push(tr);
      if (tr.seq <= this.baseCut) return [];
      applyTrade(this.forming, tr);
      return [{ kind: "forming", bar: { ...this.forming } }];
    }
    if (!this.isAfterCurrent(b)) return []; // late trade for an older bucket; klines settle it
    const out = this.rollTo(b);
    if (out.at(-1)?.kind === "resync") return out;
    this.forming = { t: b, o: tr.p, h: tr.p, l: tr.p, c: tr.p, v: tr.q, closed: false, ...(tr.buy === undefined ? {} : { bv: tr.buy ? tr.q : 0 }) };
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
      if (k.cut === null || k.cut < this.klineCut) return [];
      this.rebase(k, k.cut);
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
    if (!k.x && k.cut === null) return []; // cannot merge it with trades; wait for trades or the final kline
    const out = this.rollTo(k.t);
    if (out.at(-1)?.kind === "resync") return out;
    this.forming = klineBar(k, false);
    this.trades = [];
    if (k.x) {
      out.push(this.finalize(k));
      return out;
    }
    this.base = klineBar(k, false);
    this.baseCut = k.cut as number;
    this.klineCut = k.cut as number;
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

  private rebase(k: Kline, cut: number): void {
    this.base = klineBar(k, false);
    this.baseCut = cut;
    this.klineCut = cut;
    this.trades = this.trades.filter((t) => t.seq > cut);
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
    if (!this.fillGaps) return out;
    // Binance and Bybit publish buckets without trades as flat, zero-volume bars.
    for (let g = prev.t + this.tfMs; g < t; g += this.tfMs) {
      const flat: Bar = { t: g, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0, closed: true, ...(prev.bv === undefined ? {} : { bv: 0 }) };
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
  // Buy volume is only kept when both the bar and the trade carry it; otherwise the bar's split would be a guess.
  if (bar.bv !== undefined) {
    if (tr.buy === undefined) delete bar.bv;
    else if (tr.buy) bar.bv += tr.q;
  }
}

function klineBar(k: Kline, closed: boolean): Bar {
  return { t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v, closed, ...(k.bv === undefined ? {} : { bv: k.bv }) };
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));
}

export function sameBar(a: Bar, b: Bar): boolean {
  return a.t === b.t && near(a.o, b.o) && near(a.h, b.h) && near(a.l, b.l) && near(a.c, b.c) && near(a.v, b.v) && (a.bv === undefined ? b.bv === undefined : b.bv !== undefined && near(a.bv, b.bv));
}
