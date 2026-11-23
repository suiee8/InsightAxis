"use client";

import { CATALOG, DEFAULT_KEYS } from "@insightaxis/indicators";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { PATTERN_LAYERS, type PatternLayer } from "./chart-engine/patterns-layers";
import type { ChartStyle, ColorMode, ScaleMode } from "./chart-engine/types";
import type { Instrument, Timeframe } from "./market/types";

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

const EXCHANGE_REPLACEMENTS: Record<string, WatchItem> = {
  "^GSPC": { venue: "gate", symbol: "SPYX/USDT", name: "SPDR S&P 500 ETF xStock", assetClass: "etf", marketType: "spot" },
  AAPL: { venue: "gate", symbol: "AAPLX/USDT", name: "Apple xStock", assetClass: "equity", marketType: "spot" },
  "EURUSD=X": { venue: "binance", symbol: "EUR/USDT", name: "Euro / Tether", assetClass: "forex", marketType: "spot" },
  "GC=F": { venue: "binance", symbol: "PAXG/USDT", name: "PAX Gold token", assetClass: "commodity", marketType: "spot" },
  "^NDX": { venue: "gate", symbol: "QQQX/USDT", name: "Invesco Nasdaq-100 ETF xStock", assetClass: "etf", marketType: "spot" },
  ...Object.fromEntries(Object.entries({
    MSFT: "Microsoft", NVDA: "NVIDIA", TSLA: "Tesla", AMZN: "Amazon", GOOGL: "Alphabet", META: "Meta",
  }).map(([symbol, name]) => [symbol, { venue: "gate", symbol: `${symbol}X/USDT`, name: `${name} xStock`, assetClass: "equity", marketType: "spot" } satisfies WatchItem])),
};

function exchangeMarket(item: WatchItem): WatchItem | undefined {
  return item.venue === "yahoo" ? EXCHANGE_REPLACEMENTS[item.symbol] : item;
}

/** Default watchlist: one of each transport (browser-direct, backend relay, delayed poll). */
export const DEFAULT_WATCHLIST: WatchItem[] = [
  { venue: "binance", symbol: "BTC/USDT", name: "Bitcoin", assetClass: "crypto", marketType: "spot" },
  { venue: "binance", symbol: "ETH/USDT", name: "Ether", assetClass: "crypto", marketType: "spot" },
  { venue: "binance", symbol: "SOL/USDT", name: "Solana", assetClass: "crypto", marketType: "spot" },
  { venue: "bybit", symbol: "BTC/USDT:USDT", name: "Bitcoin perpetual", assetClass: "crypto", marketType: "perp" },
  { venue: "coinbase", symbol: "BTC/USD", name: "Bitcoin", assetClass: "crypto", marketType: "spot" },
  ...Object.values(EXCHANGE_REPLACEMENTS).slice(0, 4),
];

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
  chartLayout: 1 | 2 | 4;
  additionalCharts: { market: WatchItem; timeframe: Timeframe }[];
  setChartLayout(count: DashboardState["chartLayout"]): void;
  setAdditionalChart(index: number, chart: DashboardState["additionalCharts"][number]): void;
  set(patch: Partial<Pick<DashboardState, "tf" | "style" | "colorMode" | "scaleMode">>): void;
  toggleIndicator(key: string): void;
  togglePatternLayer(layer: PatternLayer): void;
  resetIndicators(): void;
  select(item: WatchItem): void;
  addToWatchlist(item: WatchItem): void;
  removeFromWatchlist(key: string): void;
  resetWatchlist(): void;
}

const MAX_WATCH = 40;
export const MAX_INDICATORS = 10;
const KNOWN = new Set(CATALOG.map((c) => c.key));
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
      indicators: [...DEFAULT_KEYS],
      patternLayers: [],
      chartLayout: 1,
      additionalCharts: DEFAULT_WATCHLIST.slice(1, 4).map((market) => ({ market, timeframe: "1m" })),
      setChartLayout: (chartLayout) => set({ chartLayout }),
      setAdditionalChart: (index, chart) => set((s) => ({
        additionalCharts: s.additionalCharts.map((current, i) => i === index ? chart : current),
      })),
      set: (patch) => set(patch),
      togglePatternLayer: (layer) =>
        set((s) => (PATTERN_LAYER_IDS.has(layer) ? { patternLayers: s.patternLayers.includes(layer) ? s.patternLayers.filter((l) => l !== layer) : [...s.patternLayers, layer] } : s)),
      toggleIndicator: (key) =>
        set((s) => {
          if (!KNOWN.has(key)) return s;
          if (s.indicators.includes(key)) return { indicators: s.indicators.filter((k) => k !== key) };
          return s.indicators.length >= MAX_INDICATORS ? s : { indicators: [...s.indicators, key] };
        }),
      resetIndicators: () => set({ indicators: [...DEFAULT_KEYS] }),
      // Yahoo has no 4h bars; fall back to 1h rather than showing an error.
      select: (item) => set((s) => ({ selected: item, tf: item.venue === "yahoo" && s.tf === "4h" ? "1h" : s.tf })),
      addToWatchlist: (item) =>
        set((s) => (s.watchlist.some((w) => watchKey(w) === watchKey(item)) ? s : { watchlist: [...s.watchlist, item].slice(-MAX_WATCH) })),
      removeFromWatchlist: (key) => set((s) => ({ watchlist: s.watchlist.filter((w) => watchKey(w) !== key) })),
      resetWatchlist: () => set({ watchlist: DEFAULT_WATCHLIST }),
    }),
    {
      name: "ia.dashboard.v1",
      version: 5,
      // Rehydrated in an effect after React hydration so server and client markup match.
      skipHydration: true,
      partialize: (s) => ({ selected: s.selected, tf: s.tf, style: s.style, colorMode: s.colorMode, scaleMode: s.scaleMode, watchlist: s.watchlist, indicators: s.indicators, patternLayers: s.patternLayers, chartLayout: s.chartLayout, additionalCharts: s.additionalCharts }),
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as Record<string, unknown>;
        if (version < 2) {
          // v1 stored a Binance symbol string only.
          const sym = typeof p.symbol === "string" ? p.symbol : "BTC/USDT";
          const known = DEFAULT_WATCHLIST.find((w) => w.venue === "binance" && w.symbol === sym);
          return {
            tf: p.tf,
            style: p.style,
            colorMode: p.colorMode,
            selected: known ?? { venue: "binance", symbol: sym, name: sym.split("/")[0], assetClass: "crypto", marketType: "spot" },
            watchlist: DEFAULT_WATCHLIST,
          };
        }
        if (version < 3 || !Array.isArray(p.indicators)) {
          p.indicators = [...DEFAULT_KEYS];
          p.patternLayers = [];
        }
        if (version < 5) {
          const selected = p.selected as WatchItem | undefined;
          const savedWatchlist = (p.watchlist as WatchItem[] | undefined) ?? DEFAULT_WATCHLIST;
          const watchlist = savedWatchlist.flatMap((item) => {
            const market = exchangeMarket(item);
            return market ? [market] : [];
          });
          const charts = p.additionalCharts as DashboardState["additionalCharts"] | undefined;
          p.selected = (selected && exchangeMarket(selected)) ?? DEFAULT_WATCHLIST[0];
          p.watchlist = [...new Map(watchlist.map((item) => [watchKey(item), item])).values()];
          if (charts) p.additionalCharts = charts.map((chart, index) => ({
            ...chart, market: exchangeMarket(chart.market) ?? DEFAULT_WATCHLIST[index + 1]!,
          }));
        }
        // Drop keys that no longer exist in the catalog.
        return {
          ...p,
          indicators: (p.indicators as unknown[]).filter((k): k is string => typeof k === "string" && KNOWN.has(k)),
          patternLayers: Array.isArray(p.patternLayers) ? (p.patternLayers as unknown[]).filter((k): k is PatternLayer => typeof k === "string" && PATTERN_LAYER_IDS.has(k)) : [],
        };
      },
    },
  ),
);
