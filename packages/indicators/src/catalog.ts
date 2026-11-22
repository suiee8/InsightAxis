import type { IndicatorSpec } from "./bank";
import { specId } from "./bank";

export type CatalogGroup = "Overlays" | "Bands and stops" | "Oscillators" | "Volume";

export interface CatalogEntry {
  /** Stable key used for persistence (the spec id). */
  key: string;
  label: string;
  group: CatalogGroup;
  spec: IndicatorSpec;
  defaultOn: boolean;
  /** One line for the picker. */
  hint: string;
}

const e = (group: CatalogGroup, label: string, spec: IndicatorSpec, hint: string, defaultOn = false): CatalogEntry => ({
  key: specId(spec),
  label,
  group,
  spec,
  defaultOn,
  hint,
});

/** Indicators the dashboard can show. Defaults are the low-lag set (HMA on price; RSI and MACD below). */
export const CATALOG: readonly CatalogEntry[] = [
  e("Overlays", "HMA 21", { kind: "hma", period: 21 }, "Hull MA: smooth with almost no lag", true),
  e("Overlays", "ALMA 9", { kind: "alma", period: 9, offset: 0.85, sigma: 6 }, "Gaussian window shifted toward the newest bar"),
  e("Overlays", "KAMA 10", { kind: "kama", period: 10, fast: 2, slow: 30 }, "Adaptive: fast in trends, slow in chop"),
  e("Overlays", "ZLEMA 21", { kind: "zlema", period: 21 }, "EMA with the trend delay removed"),
  e("Overlays", "T3 5", { kind: "t3", period: 5, vfactor: 0.7 }, "Tillson: six chained EMAs, very smooth"),
  e("Overlays", "VWAP (session)", { kind: "vwap", mode: "session" }, "Volume-weighted price since 00:00 UTC"),
  e("Bands and stops", "Supertrend 10, 3", { kind: "supertrend", period: 10, mult: 3 }, "ATR stop-and-reverse line"),
  e("Bands and stops", "Bollinger 20, 2", { kind: "bollinger", period: 20, mult: 2, squeezeLookback: 120 }, "SMA ± 2σ; %B and squeeze are in the legend"),
  e("Bands and stops", "Keltner 20, 10, 2", { kind: "keltner", emaPeriod: 20, atrPeriod: 10, mult: 2 }, "EMA of close, plus and minus 2 ATR"),
  e("Oscillators", "RSI 14", { kind: "rsi", period: 14 }, "Wilder RSI", true),
  e("Oscillators", "MACD 12 26 9", { kind: "macd", fast: 12, slow: 26, signal: 9 }, "Line, signal and histogram", true),
  e("Oscillators", "ADX 14 (+DI/−DI)", { kind: "adx", period: 14 }, "Trend strength and direction"),
  e("Oscillators", "RSI divergence", { kind: "rsidiv", rsiPeriod: 14, left: 5, right: 5, maxBars: 60 }, "Markers on confirmed bullish/bearish divergences"),
  e("Volume", "OBV", { kind: "obv" }, "On-balance volume"),
  e("Volume", "Volume delta", { kind: "vdelta" }, "Taker buy minus taker sell volume per bar. Binance spot only; n/a elsewhere"),
  e("Volume", "CVD (UTC session)", { kind: "cvd" }, "Running volume delta from 00:00 UTC. Binance spot only; n/a elsewhere"),
];

export const DEFAULT_KEYS: readonly string[] = CATALOG.filter((c) => c.defaultOn).map((c) => c.key);

export function specsFor(keys: readonly string[]): IndicatorSpec[] {
  const byKey = new Map(CATALOG.map((c) => [c.key, c.spec]));
  const specs: IndicatorSpec[] = [];
  for (const k of keys) {
    const s = byKey.get(k);
    if (s) specs.push(s);
  }
  // Heikin-Ashi is data for the chart style, not a visible indicator.
  specs.push({ kind: "ha" });
  return specs;
}
