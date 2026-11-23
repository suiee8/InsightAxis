import type { DegreeId } from "@insightaxis/ew-engine";
import type { Layer } from "@insightaxis/patterns";

/** What the user can switch on. Each one maps to engine layers. */
export type PatternLayer = "structure" | "sweeps" | "zones" | "candles" | "chart" | "ewMinor" | "ewIntermediate" | "ewMajor";

export const PATTERN_LAYERS: { id: PatternLayer; label: string; hint: string; engine: Layer[]; ew?: DegreeId }[] = [
  { id: "structure", label: "Market structure", hint: "Swing labels (HH, HL, LH, LL) and BOS / CHoCH lines", engine: ["swing", "structure"] },
  { id: "sweeps", label: "Liquidity sweeps", hint: "Wicks through a swing or equal highs/lows that close back inside", engine: ["sweep"] },
  { id: "zones", label: "Supply and demand zones", hint: "Base plus impulse; fades when mitigated", engine: ["zone"] },
  { id: "candles", label: "Candlestick patterns", hint: "Hammer, engulfing, stars, soldiers and more", engine: ["candle"] },
  { id: "chart", label: "Chart patterns", hint: "Confirmed reversals, consolidations and range breakouts", engine: ["chart"] },
  { id: "ewMinor", label: "Elliott Wave, minor", hint: "Best-scoring count of 2.5 ATR swings, with its invalidation level", engine: [], ew: "minor" },
  { id: "ewIntermediate", label: "Elliott Wave, intermediate", hint: "Best-scoring count of 5 ATR swings, with its invalidation level", engine: [], ew: "intermediate" },
  { id: "ewMajor", label: "Elliott Wave, major", hint: "Best-scoring count of 10 ATR swings, with its invalidation level", engine: [], ew: "major" },
];

/** Elliott Wave degrees behind a set of toggles. */
export function ewDegrees(on: readonly PatternLayer[]): Set<DegreeId> {
  const out = new Set<DegreeId>();
  for (const l of PATTERN_LAYERS) if (l.ew && on.includes(l.id)) out.add(l.ew);
  return out;
}

/** Engine layers behind a set of toggles. */
export function engineLayers(on: readonly PatternLayer[]): Set<Layer> {
  const out = new Set<Layer>();
  for (const l of PATTERN_LAYERS) if (on.includes(l.id)) for (const e of l.engine) out.add(e);
  return out;
}

/** Short names for markers and the list. */
export const CANDLE_LABEL: Record<string, string> = {
  doji: "Doji",
  hammer: "Hammer",
  "hanging-man": "Hanging man",
  "inverted-hammer": "Inv. hammer",
  "shooting-star": "Shooting star",
  "bullish-engulfing": "Engulfing",
  "bearish-engulfing": "Engulfing",
  "bullish-harami": "Harami",
  "bearish-harami": "Harami",
  "piercing-line": "Piercing",
  "dark-cloud-cover": "Dark cloud",
  "morning-star": "Morning star",
  "evening-star": "Evening star",
  "three-white-soldiers": "3 soldiers",
  "three-black-crows": "3 crows",
  "bullish-marubozu": "Marubozu",
  "bearish-marubozu": "Marubozu",
  "tweezer-top": "Tweezer top",
  "tweezer-bottom": "Tweezer bottom",
  "inside-bar": "Inside bar",
  "spinning-top": "Spinning top",
  "dragonfly-doji": "Dragonfly doji",
  "gravestone-doji": "Gravestone doji",
  "bullish-outside-bar": "Bullish outside bar",
  "bearish-outside-bar": "Bearish outside bar",
};

export const CHART_LABEL: Record<string, string> = {
  "double-top": "Double top",
  "double-bottom": "Double bottom",
  "head-and-shoulders": "Head and shoulders",
  "inverse-head-and-shoulders": "Inverse head and shoulders",
  "ascending-triangle": "Ascending triangle",
  "descending-triangle": "Descending triangle",
  "symmetrical-triangle": "Symmetrical triangle",
  "triple-top": "Triple top",
  "triple-bottom": "Triple bottom",
  "rising-wedge": "Rising wedge",
  "falling-wedge": "Falling wedge",
  "bullish-flag": "Bullish flag",
  "bearish-flag": "Bearish flag",
  "bullish-pennant": "Bullish pennant",
  "bearish-pennant": "Bearish pennant",
  "ascending-channel": "Ascending channel",
  "descending-channel": "Descending channel",
  "cup-and-handle": "Cup and handle",
  "inverse-cup-and-handle": "Inverse cup and handle",
  "range-breakout": "Range breakout",
};
