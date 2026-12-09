import type { Bar, Column, IndicatorMeta } from "@insightaxis/indicators";
import type { EwState } from "@insightaxis/ew-engine";
import type { PatternEvent } from "@insightaxis/patterns";
import type { BarUpdate, SnapshotBars } from "../market/types";

export type ChartStyle = "candles" | "hollow" | "heikin-ashi" | "line" | "area";
export type ColorMode = "mono" | "classic" | "brand";
/** Price axis: linear, logarithmic, or percent change from the first visible bar. */
export type ScaleMode = "normal" | "log" | "percent";

export const SCALE_MODES: { id: ScaleMode; label: string; title: string }[] = [
  { id: "normal", label: "Lin", title: "Linear price scale" },
  { id: "log", label: "Log", title: "Logarithmic price scale" },
  { id: "percent", label: "%", title: "Percent change from the first visible bar" },
];

export const CHART_STYLES: { id: ChartStyle; label: string }[] = [
  { id: "candles", label: "Candles" },
  { id: "hollow", label: "Hollow" },
  { id: "heikin-ashi", label: "Heikin-Ashi" },
  { id: "line", label: "Line" },
  { id: "area", label: "Area" },
];

export interface EngineSnapshot {
  symbol: string;
  timeframe: string;
  bars: SnapshotBars;
  meta: IndicatorMeta[];
  columns: Column[];
  ind: Float64Array[];
  /** Bars added at the start since the previous snapshot; the view stays where it was. */
  prepended?: number;
  /** Price decimals from the instrument; inferred from the data when absent. */
  precision?: number | null;
  /** Keep the bars on screen (indicator set changed; same bars). */
  keepView?: boolean;
  /** Instrument key for drawings (enue:symbol); drawings follow it across timeframes. */
  drawingKey?: string;
  /** Structure and pattern events for every closed bar in this snapshot. */
  patterns?: readonly PatternEvent[];
  /** Elliott Wave candidates for this snapshot. */
  ew?: EwState;
}

/**
 * Chart engine adapter. The default implementation is TradingView Lightweight
 * Charts (Apache-2.0). A licensed Advanced Charts implementation can be added
 * behind a feature flag without touching the dashboard.
 */
export interface ChartEngine {
  readonly id: string;
  setSnapshot(snapshot: EngineSnapshot): void;
  /** Ordered live updates. A bar with an existing time replaces it; newer bars append. */
  /** Returns false when updates were deferred (very wide windows batch to one draw per second). */
  applyUpdates(updates: readonly BarUpdate[]): boolean;
  setStyle(style: ChartStyle): void;
  setColorMode(mode: ColorMode): void;
  setScaleMode(mode: ScaleMode): void;
  /** Number of bars currently loaded. */
  barCount(): number;
  /** Called (throttled) when the user scrolls near the oldest loaded bar. */
  onNearStart(cb: () => void): void;
  lastBar(): Bar | null;
  screenshot(): HTMLCanvasElement;
  destroy(): void;
}

export interface EngineInit {
  style: ChartStyle;
  colorMode: ColorMode;
  scaleMode?: ScaleMode;
}

export type ChartEngineFactory = (host: HTMLElement, init: EngineInit) => ChartEngine;
