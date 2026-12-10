"use client";

import { CATALOG, DEFAULT_KEYS } from "@insightaxis/indicators";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { PATTERN_LAYERS, type PatternLayer } from "./chart-engine/patterns-layers";
import type { ChartStyle, ColorMode, ScaleMode } from "./chart-engine/types";
import { TIMEFRAMES, type Instrument, type Timeframe } from "./market/types";
import { ACTIVE_MARKETS, activeMarket } from "./markets";

/** What the dashboard needs to know about a symbol before the API answers. */
export interface WatchItem {
  venue: string;
  symbol: string;
  name: string;
  assetClass: Instrument["asset_class"];
  marketType: Instrument["market_type"];
}

export const watchKey = (w: Pick<WatchItem, "venue" | "symbol">): string => `${w.venue}:${w.symbol}`;

export const fromInstrument = (i: Instrument): WatchItem => ({
  venue: i.venue,
  symbol: i.symbol,
  name: i.name,
  assetClass: i.asset_class,
  marketType: i.market_type,
});

export const DEFAULT_WATCHLIST: WatchItem[] = ACTIVE_MARKETS.map(
  ({ venue, symbol, name, assetClass, marketType }) => ({ venue, symbol, name, assetClass, marketType }),
);

function savedMarket(value: unknown): WatchItem | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { venue, symbol } = value as Partial<WatchItem>;
  return activeMarket(venue, symbol);
}

interface DashboardState {
  selected: WatchItem;
  tf: Timeframe;
  style: ChartStyle;
  colorMode: ColorMode;
  scaleMode: ScaleMode;
  watchlist: WatchItem[];
  /** Catalog keys of the indicators shown on the chart. */
  indicators: string[];
  /** Pattern layers drawn on the chart (see PATTERN_LAYERS). Off by default. */
  patternLayers: PatternLayer[];
  set(patch: Partial<Pick<DashboardState, "tf" | "style" | "colorMode" | "scaleMode">>): void;
  toggleIndicator(key: string): void;
  togglePatternLayer(layer: PatternLayer): void;
  resetIndicators(): void;
  select(item: WatchItem): void;
  addToWatchlist(item: WatchItem): void;
  removeFromWatchlist(key: string): void;
  resetWatchlist(): void;
}

export const MAX_INDICATORS = 10;
const KNOWN = new Set(CATALOG.map((c) => c.key));
const CHART_DEFAULTS = CATALOG.filter(entry => entry.defaultOn && entry.group === "Overlays").map(entry => entry.key);
const PATTERN_LAYER_IDS = new Set<string>(PATTERN_LAYERS.map((l) => l.id));

/** UI preferences only (no secrets, no market data). */
export const useDashboard = create<DashboardState>()(
  persist(
    (set) => ({
      selected: DEFAULT_WATCHLIST[0] as WatchItem,
      tf: "1m",
      style: "candles",
      colorMode: "mono",
      scaleMode: "normal",
      watchlist: DEFAULT_WATCHLIST,
      indicators: [...CHART_DEFAULTS],
      patternLayers: [],
      set: (patch) => set(patch),
      togglePatternLayer: (layer) =>
        set((s) => (PATTERN_LAYER_IDS.has(layer) ? { patternLayers: s.patternLayers.includes(layer) ? s.patternLayers.filter((l) => l !== layer) : [...s.patternLayers, layer] } : s)),
      toggleIndicator: (key) =>
        set((s) => {
          if (!KNOWN.has(key)) return s;
          if (s.indicators.includes(key)) return { indicators: s.indicators.filter((k) => k !== key) };
          return s.indicators.length >= MAX_INDICATORS ? s : { indicators: [...s.indicators, key] };
        }),
      resetIndicators: () => set({ indicators: [...CHART_DEFAULTS] }),
      select: (item) => {
        const selected = savedMarket(item);
        if (selected) set({ selected });
      },
      addToWatchlist: (item) => {
        const market = savedMarket(item);
        if (market) set((s) => s.watchlist.some((w) => watchKey(w) === watchKey(market))
          ? s : { watchlist: [...s.watchlist, market] });
      },
      removeFromWatchlist: (key) => set((s) => ({ watchlist: s.watchlist.filter((w) => watchKey(w) !== key) })),
      resetWatchlist: () => set({ watchlist: DEFAULT_WATCHLIST }),
    }),
    {
      name: "ia.dashboard.v1",
      version: 7,
      // Rehydrated in an effect after React hydration so server and client markup match.
      skipHydration: true,
      partialize: (s): Partial<DashboardState> => ({ selected: s.selected, tf: s.tf, style: s.style, colorMode: s.colorMode, scaleMode: s.scaleMode, watchlist: s.watchlist, indicators: s.indicators, patternLayers: s.patternLayers }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<DashboardState> & { symbol?: string };
        const selected = savedMarket(saved.selected) ?? activeMarket("binance", saved.symbol);
        const watchlist = Array.isArray(saved.watchlist) ? saved.watchlist.flatMap((item) => savedMarket(item) ?? []) : [];
        return {
          ...current,
          selected: selected ?? current.selected,
          tf: saved.tf && TIMEFRAMES.includes(saved.tf) ? saved.tf : current.tf,
          style: saved.style === "heikin-ashi" || saved.style === "hollow" || saved.style === "line" || saved.style === "area" ? saved.style : current.style,
          colorMode: saved.colorMode === "classic" || saved.colorMode === "brand" ? saved.colorMode : current.colorMode,
          scaleMode: saved.scaleMode === "log" || saved.scaleMode === "percent" ? saved.scaleMode : current.scaleMode,
          watchlist: watchlist.length
            ? [...new Map(watchlist.map((item) => [watchKey(item), item])).values()]
            : current.watchlist,
          indicators: Array.isArray(saved.indicators)
            ? [...new Set(saved.indicators.filter((key) => KNOWN.has(key)))].slice(0, MAX_INDICATORS) : current.indicators,
          patternLayers: Array.isArray(saved.patternLayers)
            ? saved.patternLayers.filter((key) => PATTERN_LAYER_IDS.has(key)) : current.patternLayers,
        };
      },
      migrate: (persisted) => {
        const saved = (persisted ?? {}) as Partial<DashboardState>;
        const indicators = saved.indicators;
        const oldDefaults = Array.isArray(indicators) && indicators.length === DEFAULT_KEYS.length &&
          DEFAULT_KEYS.every(key => indicators.includes(key));
        return { ...saved, indicators: oldDefaults ? [...CHART_DEFAULTS] : indicators };
      },
    },
  ),
);
