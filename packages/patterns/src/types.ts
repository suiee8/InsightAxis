import type { Bar } from "@insightaxis/indicators";

/** A point on the chart: bar time in epoch milliseconds and a price. */
export interface Pt {
  t: number;
  p: number;
}

/**
 * The closed bars seen so far, as parallel arrays, plus the ATR of every bar (NaN while it warms up).
 * Engines read from it and never write to it. Index i is the bar being processed.
 */
export interface Series {
  t: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  atr: number[];
  readonly length: number;
}

export interface Swing {
  kind: "high" | "low";
  /** Index and time of the pivot bar itself. */
  index: number;
  t: number;
  price: number;
  /** The bar at which it became known: `right` bars after the pivot. */
  confirmedIndex: number;
  confirmedT: number;
  /** Higher high / lower high / higher low / lower low versus the previous swing of the same kind. */
  label: "HH" | "LH" | "HL" | "LL" | null;
}

export type Layer = "swing" | "structure" | "sweep" | "zone" | "candle" | "chart";

/**
 * Every event is final the moment it is emitted: it is tied to the closed bar `index` / `t` at which it
 * became knowable, and nothing is rewritten afterwards. A zone changing state is a new event.
 */
interface EventBase {
  /** Stable id: layer, kind and the bar time(s) that define it. */
  id: string;
  layer: Layer;
  index: number;
  t: number;
}

export interface SwingEvent extends EventBase {
  layer: "swing";
  kind: "swing";
  swing: Swing;
}

export interface StructureEvent extends EventBase {
  layer: "structure";
  /** BOS: a close beyond the last swing in the direction of the trend. CHoCH: a close beyond it against the trend. */
  kind: "BOS" | "CHoCH";
  dir: "up" | "down";
  level: number;
  /** The swing that was broken. */
  from: { index: number; t: number };
  /** Trend after this event. */
  trend: "up" | "down";
}

export interface SweepEvent extends EventBase {
  layer: "sweep";
  kind: "sweep";
  /** high: price pierced a pool of highs and closed back below it. low: the mirror. */
  side: "high" | "low";
  level: number;
  /** Time of the first swing that formed the pool. */
  poolT: number;
  /** Swings in the pool: 1 for a single swing, 2 or more for equal highs / equal lows. */
  touches: number;
  /** Highest high (or lowest low) while the level was pierced. */
  extreme: number;
  /** extreme beyond level, in price and in ATR. */
  penetration: number;
  penetrationAtr: number;
  /** Bars from the first piercing bar to the closing bar, inclusive. */
  bars: number;
}

export interface Zone {
  id: string;
  side: "demand" | "supply";
  /** Base: first and last bar times. */
  t0: number;
  t1: number;
  top: number;
  bottom: number;
  createdIndex: number;
  createdT: number;
  baseBars: number;
  impulseBars: number;
  /** Displacement of the impulse in ATR (ATR measured on the last base bar). */
  impulseAtr: number;
}

export interface ZoneEvent extends EventBase {
  layer: "zone";
  kind: "zone-created" | "zone-tested" | "zone-mitigated";
  zone: Zone;
  /** Times price has re-entered the zone, counting this event. */
  touches: number;
}

export type CandleName =
  | "doji"
  | "hammer"
  | "hanging-man"
  | "inverted-hammer"
  | "shooting-star"
  | "bullish-engulfing"
  | "bearish-engulfing"
  | "bullish-harami"
  | "bearish-harami"
  | "piercing-line"
  | "dark-cloud-cover"
  | "morning-star"
  | "evening-star"
  | "three-white-soldiers"
  | "three-black-crows"
  | "bullish-marubozu"
  | "bearish-marubozu"
  | "tweezer-top"
  | "tweezer-bottom"
  | "inside-bar"
  | "spinning-top"
  | "dragonfly-doji"
  | "gravestone-doji"
  | "bullish-outside-bar"
  | "bearish-outside-bar";

export interface CandleEvent extends EventBase {
  layer: "candle";
  kind: CandleName;
  dir: "bull" | "bear" | "neutral";
  /** Bars in the pattern (the event is on the last one). */
  bars: number;
  /** Body as a percentage of the confirming candle's range. Descriptive only. */
  strength: number;
}

export type ChartKind =
  | "double-top"
  | "double-bottom"
  | "head-and-shoulders"
  | "inverse-head-and-shoulders"
  | "ascending-triangle"
  | "descending-triangle"
  | "symmetrical-triangle"
  | "triple-top"
  | "triple-bottom"
  | "rising-wedge"
  | "falling-wedge"
  | "bullish-flag"
  | "bearish-flag"
  | "bullish-pennant"
  | "bearish-pennant"
  | "ascending-channel"
  | "descending-channel"
  | "cup-and-handle"
  | "inverse-cup-and-handle"
  | "range-breakout";

export interface ChartPatternEvent extends EventBase {
  layer: "chart";
  kind: ChartKind;
  /** Direction of the confirmed breakout. */
  dir: "bull" | "bear";
  /** The swings that define the pattern, oldest first. */
  points: Pt[];
  /** Neckline or breakout line, as two points. */
  line: [Pt, Pt];
  /** Second boundary for triangles. */
  line2: [Pt, Pt] | null;
  /** Measured-move target. */
  target: number;
  /** The level that was broken, at the breakout bar. */
  level: number;
  /** ATR-scaled geometry and breakout strength, not an outcome estimate. */
  quality: number;
}

export type PatternEvent = SwingEvent | StructureEvent | SweepEvent | ZoneEvent | CandleEvent | ChartPatternEvent;

export type { Bar };
