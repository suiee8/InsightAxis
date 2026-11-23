import type { CandleEvent, CandleName, Series } from "./types";

export interface CandleParams {
  /** Bars before a pattern used to judge the prior trend. */
  trendBars: number;
  /** Prior trend: the close moved at least this many ATR over `trendBars`. */
  trendAtr: number;
  /** A "long" body is at least this many ATR. */
  longBodyAtr: number;
  /** A doji's body is at most this fraction of its range, and its range at least this many ATR. */
  dojiBody: number;
  dojiRangeAtr: number;
}

export const DEFAULT_CANDLES: CandleParams = { trendBars: 5, trendAtr: 1.5, longBodyAtr: 0.8, dojiBody: 0.1, dojiRangeAtr: 0.5 };

/**
 * Candlestick patterns, evaluated on each closed bar from that bar and the bars before it.
 *
 * The definitions are explicit and scaled by ATR instead of by fixed percentages. They are our own
 * (TA-Lib's CDL functions use different averaging windows); see docs/phases/phase-4.md for each rule.
 * Reversal patterns that need a prior trend (hammer, hanging man, shooting star, inverted hammer,
 * piercing line, dark cloud, stars, tweezers) test the move over `trendBars` bars before the pattern.
 * Engulfing, three soldiers/crows, marubozu, doji and inside bar are context-free.
 */
export class CandlePatterns {
  constructor(readonly p: CandleParams = DEFAULT_CANDLES) {}

  next(s: Series): CandleEvent[] {
    const i = s.length - 1;
    const atr = s.atr[i] as number;
    if (i < 2 || Number.isNaN(atr)) return [];
    const out: CandleEvent[] = [];
    const candleRange = (s.h[i] as number) - (s.l[i] as number);
    const candleBody = Math.abs((s.c[i] as number) - (s.o[i] as number));
    const strength = candleRange > 0 ? Math.min(100, Math.round(100 * candleBody / candleRange)) : 0;
    const add = (kind: CandleName, dir: CandleEvent["dir"], bars: number): void => {
      out.push({ id: `candle:${kind}:${s.t[i]}`, layer: "candle", kind, dir, bars, strength, index: i, t: s.t[i] as number });
    };
    const { o, h, l, c } = s;
    const O = (k: number): number => o[k] as number;
    const H = (k: number): number => h[k] as number;
    const L = (k: number): number => l[k] as number;
    const C = (k: number): number => c[k] as number;
    const body = (k: number): number => Math.abs(C(k) - O(k));
    const range = (k: number): number => H(k) - L(k);
    const top = (k: number): number => Math.max(O(k), C(k));
    const bottom = (k: number): number => Math.min(O(k), C(k));
    const upper = (k: number): number => H(k) - top(k);
    const lower = (k: number): number => bottom(k) - L(k);
    const bull = (k: number): boolean => C(k) > O(k);
    const bear = (k: number): boolean => C(k) < O(k);
    const long = (k: number): boolean => body(k) >= this.p.longBodyAtr * atr;
    const trend = (first: number): "up" | "down" | null => {
      const from = first - 1 - this.p.trendBars;
      if (from < 0) return null;
      const move = C(first - 1) - C(from);
      return move >= this.p.trendAtr * atr ? "up" : move <= -this.p.trendAtr * atr ? "down" : null;
    };

    // ---- one bar ----------------------------------------------------------------------------------------
    const r = range(i);
    const b = body(i);
    if (r > 0) {
      if (b <= this.p.dojiBody * r && r >= this.p.dojiRangeAtr * atr) {
        add("doji", "neutral", 1);
        if (upper(i) <= 0.1 * r && lower(i) >= 0.7 * r) add("dragonfly-doji", "neutral", 1);
        if (lower(i) <= 0.1 * r && upper(i) >= 0.7 * r) add("gravestone-doji", "neutral", 1);
      }
      if (b > this.p.dojiBody * r && b <= 0.3 * r && upper(i) >= b && lower(i) >= b) add("spinning-top", "neutral", 1);
      if (b >= 0.95 * r && b >= atr) add(bull(i) ? "bullish-marubozu" : "bearish-marubozu", bull(i) ? "bull" : "bear", 1);
      const smallUpper = upper(i) <= 0.1 * r;
      const smallLower = lower(i) <= 0.1 * r;
      const hammerShape = lower(i) >= 2 * b && smallUpper && b > 0 && r >= this.p.dojiRangeAtr * atr;
      const starShape = upper(i) >= 2 * b && smallLower && b > 0 && r >= this.p.dojiRangeAtr * atr;
      const t1 = trend(i);
      if (hammerShape && t1 === "down") add("hammer", "bull", 1);
      if (hammerShape && t1 === "up") add("hanging-man", "bear", 1);
      if (starShape && t1 === "down") add("inverted-hammer", "bull", 1);
      if (starShape && t1 === "up") add("shooting-star", "bear", 1);
    }
    if (H(i) < H(i - 1) && L(i) > L(i - 1)) add("inside-bar", "neutral", 1);
    if (H(i) > H(i - 1) && L(i) < L(i - 1) && b >= 0.5 * r && O(i) !== C(i)) {
      add(bull(i) ? "bullish-outside-bar" : "bearish-outside-bar", bull(i) ? "bull" : "bear", 2);
    }

    // ---- two bars -------------------------------------------------------------------------------------------
    const p = i - 1;
    if (bear(p) && bull(i) && C(i) > O(p) && O(i) < C(p)) add("bullish-engulfing", "bull", 2);
    if (bull(p) && bear(i) && O(i) > C(p) && C(i) < O(p)) add("bearish-engulfing", "bear", 2);
    if (bear(p) && long(p) && bull(i) && O(i) > C(p) && C(i) < O(p)) add("bullish-harami", "bull", 2);
    if (bull(p) && long(p) && bear(i) && O(i) < C(p) && C(i) > O(p)) add("bearish-harami", "bear", 2);
    const t2 = trend(p);
    const mid = (O(p) + C(p)) / 2;
    if (t2 === "down" && bear(p) && long(p) && bull(i) && O(i) < L(p) && C(i) > mid && C(i) < O(p)) add("piercing-line", "bull", 2);
    if (t2 === "up" && bull(p) && long(p) && bear(i) && O(i) > H(p) && C(i) < mid && C(i) > O(p)) add("dark-cloud-cover", "bear", 2);
    if (t2 === "up" && bull(p) && bear(i) && Math.abs(H(i) - H(p)) <= 0.05 * atr) add("tweezer-top", "bear", 2);
    if (t2 === "down" && bear(p) && bull(i) && Math.abs(L(i) - L(p)) <= 0.05 * atr) add("tweezer-bottom", "bull", 2);

    // ---- three bars -------------------------------------------------------------------------------------------
    const a = i - 2;
    const t3 = trend(a);
    const small = (k: number): boolean => body(k) <= 0.3 * body(a);
    if (t3 === "down" && bear(a) && long(a) && small(p) && top(p) <= C(a) && bull(i) && C(i) > (O(a) + C(a)) / 2) add("morning-star", "bull", 3);
    if (t3 === "up" && bull(a) && long(a) && small(p) && bottom(p) >= C(a) && bear(i) && C(i) < (O(a) + C(a)) / 2) add("evening-star", "bear", 3);
    const strong = (k: number): boolean => body(k) >= 0.5 * atr;
    if ([a, p, i].every((k) => bull(k) && strong(k) && upper(k) <= 0.3 * body(k)) && O(p) > O(a) && O(p) <= C(a) && O(i) > O(p) && O(i) <= C(p) && C(p) > C(a) && C(i) > C(p)) {
      add("three-white-soldiers", "bull", 3);
    }
    if ([a, p, i].every((k) => bear(k) && strong(k) && lower(k) <= 0.3 * body(k)) && O(p) < O(a) && O(p) >= C(a) && O(i) < O(p) && O(i) >= C(p) && C(p) < C(a) && C(i) < C(p)) {
      add("three-black-crows", "bear", 3);
    }
    return out;
  }
}
