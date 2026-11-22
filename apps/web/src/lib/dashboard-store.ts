"use client";

import { CATALOG, DEFAULT_KEYS } from "@insightaxis/indicators";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ChartStyle, ColorMode } from "./chart-engine/types";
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

/** Default watchlist: one of each transport (browser-direct, backend relay, delayed poll). */
export const DEFAULT_WATCHLIST: WatchItem[] = [
  { venue: "binance", symbol: "BTC/USDT", name: "Bitcoin", assetClass: "crypto", marketType: "spot" },
  { venue: "binance", symbol: "ETH/USDT", name: "Ether", assetClass: "crypto", marketType: "spot" },
  { venue: "binance", symbol: "SOL/USDT", name: "Solana", assetClass: "crypto", marketType: "spot" },
  { venue: "bybit", symbol: "BTC/USDT:USDT", name: "Bitcoin perpetual", assetClass: "crypto", marketType: "perp" },
  { venue: "coinbase", symbol: "BTC/USD", name: "Bitcoin", assetClass: "crypto", marketType: "spot" },
  { venue: "yahoo", symbol: "^GSPC", name: "S&P 500", assetClass: "index", marketType: "cash" },
  { venue: "yahoo", symbol: "AAPL", name: "Apple Inc.", assetClass: "equity", marketType: "cash" },
  { venue: "yahoo", symbol: "EURUSD=X", name: "EUR/USD", assetClass: "forex", marketType: "cash" },
  { venue: "yahoo", symbol: "GC=F", name: "Gold", assetClass: "commodity", marketType: "future" },
];

interface DashboardState {
  selected: WatchItem;
  tf: Timeframe;
  style: ChartStyle;
  colorMode: ColorMode;
  watchlist: WatchItem[];
  /** Catalog keys of the indicators shown on the chart. */
  indicators: string[];
  set(patch: Partial<Pick<DashboardState, "tf" | "style" | "colorMode">>): void;
  toggleIndicator(key: string): void;
  resetIndicators(): void;
  select(item: WatchItem): void;
  addToWatchlist(item: WatchItem): void;
  removeFromWatchlist(key: string): void;
  resetWatchlist(): void;
}

const MAX_WATCH = 40;
export const MAX_INDICATORS = 10;
const KNOWN = new Set(CATALOG.map((c) => c.key));

/** UI preferences only (no secrets, no market data). */
export const useDashboard = create<DashboardState>()(
  persist(
    (set) => ({
      selected: DEFAULT_WATCHLIST[0] as WatchItem,
      tf: "1m",
      style: "candles",
      colorMode: "mono",
      watchlist: DEFAULT_WATCHLIST,
      indicators: [...DEFAULT_KEYS],
      set: (patch) => set(patch),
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
      version: 3,
      // Rehydrated in an effect after React hydration so server and client markup match.
      skipHydration: true,
      partialize: (s) => ({ selected: s.selected, tf: s.tf, style: s.style, colorMode: s.colorMode, watchlist: s.watchlist, indicators: s.indicators }),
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
        if (version < 3 || !Array.isArray(p.indicators)) return { ...p, indicators: [...DEFAULT_KEYS] };
        // Drop keys that no longer exist in the catalog.
        return { ...p, indicators: (p.indicators as unknown[]).filter((k): k is string => typeof k === "string" && KNOWN.has(k)) };
      },
    },
  ),
);
