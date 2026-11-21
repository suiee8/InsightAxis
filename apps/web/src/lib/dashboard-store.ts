"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ChartStyle, ColorMode } from "./chart-engine/types";
import type { Timeframe } from "./market/types";

export interface WatchItem {
  symbol: string;
  name: string;
}

/** Phase 1 watchlist: Binance spot. Universal search across providers arrives in Phase 2. */
export const WATCHLIST: WatchItem[] = [
  { symbol: "BTC/USDT", name: "Bitcoin" },
  { symbol: "ETH/USDT", name: "Ether" },
  { symbol: "SOL/USDT", name: "Solana" },
  { symbol: "BNB/USDT", name: "BNB" },
  { symbol: "XRP/USDT", name: "XRP" },
  { symbol: "DOGE/USDT", name: "Dogecoin" },
];

interface DashboardState {
  symbol: string;
  tf: Timeframe;
  style: ChartStyle;
  colorMode: ColorMode;
  set(patch: Partial<Pick<DashboardState, "symbol" | "tf" | "style" | "colorMode">>): void;
}

/** UI preferences only (no secrets, no market data). */
export const useDashboard = create<DashboardState>()(
  persist(
    (set) => ({
      symbol: "BTC/USDT",
      tf: "1m",
      style: "candles",
      colorMode: "mono",
      set: (patch) => set(patch),
    }),
    // Rehydrated in an effect after React hydration so server and client markup match.
    { name: "ia.dashboard.v1", version: 1, skipHydration: true },
  ),
);
