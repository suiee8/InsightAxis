import type { Bar, Column, IndicatorMeta } from "@insightaxis/indicators";
import type { BarUpdate, SnapshotBars } from "../market/types";

export type ChartStyle = "candles" | "hollow" | "heikin-ashi" | "line" | "area";
export type ColorMode = "mono" | "classic";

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
  applyUpdates(updates: readonly BarUpdate[]): void;
  setStyle(style: ChartStyle): void;
  setColorMode(mode: ColorMode): void;
  /** Number of bars currently loaded. */
  barCount(): number;
  lastBar(): Bar | null;
  screenshot(): HTMLCanvasElement;
  destroy(): void;
}

export interface EngineInit {
  style: ChartStyle;
  colorMode: ColorMode;
}

export type ChartEngineFactory = (host: HTMLElement, init: EngineInit) => ChartEngine;
