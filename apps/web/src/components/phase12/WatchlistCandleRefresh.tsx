"use client";

import { useEffect } from "react";
import { API_URL, PUBLIC_MODE } from "@/lib/config";
import { useDashboard } from "@/lib/dashboard-store";

const holdoutEnd = Date.UTC(2026, 0, 1);
const periods = { "4h": 14_400_000, "1d": 86_400_000 };

export function WatchlistCandleRefresh() {
  useEffect(() => {
    if (PUBLIC_MODE === "demo") return;
    const controller = new AbortController();
    let timer = 0;
    async function update() {
      if (!document.hidden && Date.now() > holdoutEnd) {
        if (!useDashboard.persist.hasHydrated()) await useDashboard.persist.rehydrate();
        const markets = useDashboard.getState().watchlist;
        const now = Date.now();
        const queue = markets.flatMap(({ venue, symbol }) => Object.entries(periods).map(([timeframe, period]) =>
          new URLSearchParams({ venue, symbol, timeframe, limit: "3", format: "columns",
            since: String(Math.max(holdoutEnd, Math.floor(now / period) * period - 3 * period)) }),
        ));
        for (let offset = 0; offset < queue.length && !controller.signal.aborted; offset += 4) {
          await Promise.allSettled(queue.slice(offset, offset + 4).map(async (query) => {
            const response = await fetch(`${API_URL}/api/v1/candles?${query}`, {
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
            });
            await response.body?.cancel();
          }));
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void update(), 240_000);
    }
    timer = window.setTimeout(() => void update(), 20000);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, []);
  return null;
}
