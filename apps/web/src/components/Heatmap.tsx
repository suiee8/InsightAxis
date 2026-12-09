"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { API_URL } from "@/lib/config";
import { useDashboard } from "@/lib/dashboard-store";
import { activeMarket, marketTypeLabel } from "@/lib/markets";

type Tile = { venue: string; symbol: string; last: number; change_pct: number | null };
type HeatmapData = { tiles: Tile[]; fetched_at: number; missing?: string[] };

/** Direction remains readable from text and border treatment as well as color. */
function shade(chg: number | null, colorMode: "mono" | "classic" | "brand"): { background: string; borderStyle?: string } {
  if (chg === null) return { background: "transparent", borderStyle: "dashed" };
  const k = Math.min(1, Math.abs(chg) / 5);
  if (colorMode === "classic") return { background: chg >= 0 ? `color-mix(in srgb, var(--up) ${8 + k * 42}%, transparent)` : `color-mix(in srgb, var(--down) ${8 + k * 42}%, transparent)` };
  if (colorMode === "brand") return chg >= 0
    ? { background: `color-mix(in srgb, var(--brand-white) ${4 + k * 26}%, transparent)` }
    : { background: `color-mix(in srgb, var(--accent) ${8 + k * 42}%, transparent)`, borderStyle: "dashed" };
  return chg >= 0
    ? { background: `color-mix(in srgb, var(--brand-white) ${4 + k * 26}%, transparent)` }
    : { background: `color-mix(in srgb, var(--subtle) ${3 + k * 17}%, transparent)`, borderStyle: "dashed" };
}

export function Heatmap({ marketId }: { marketId?: string } = {}) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [data, setData] = useState<HeatmapData | null>(null);
  const [error, setError] = useState(false);
  const select = useDashboard((s) => s.select);
  const colorMode = useDashboard((s) => s.colorMode);
  const router = useRouter();

  useEffect(() => {
    if (!useDashboard.persist.hasHydrated()) void useDashboard.persist.rehydrate();
    const node = root.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), { rootMargin: "180px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let active: AbortController | undefined;
    let timer = 0;
    async function load() {
      if (document.hidden || active) return;
      const controller = new AbortController();
      active = controller;
      try {
        const res = await fetch(`${API_URL}/api/v1/heatmap?universe=global`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (!res.ok) throw new Error("Quote request failed");
        const result = await res.json() as HeatmapData;
        if (!controller.signal.aborted) {
          setData(result);
          setError(false);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (active === controller) active = undefined;
        if (!controller.signal.aborted) timer = window.setTimeout(() => void load(), 30_000);
      }
    }
    function visibilityChanged() {
      clearTimeout(timer);
      if (document.hidden) {
        active?.abort();
        active = undefined;
      } else void load();
    }
    void load();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      active?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [visible]);

  const tiles = data?.tiles.flatMap((quote) => {
    const market = activeMarket(quote.venue, quote.symbol);
    return market && (!marketId || market.id === marketId) ? [{ quote, market }] : [];
  }) ?? [];
  return (
    <div ref={root}>
      <p className="count" role="status">
        {error ? "Quote refresh unavailable" : data ? `Binance · refreshed ${new Date(data.fetched_at).toLocaleTimeString()}` : "Loading quotes…"}
      </p>
      {tiles.length > 0 ? <div className="heatmap">
        {tiles.map(({ quote, market }) => <button
          key={market.id} type="button" className="tile"
          style={shade(quote.change_pct, colorMode)}
          onClick={() => { select(market); router.push("/trading"); }}
        >
          <span className="tile-name">{market.name}<small>{marketTypeLabel(market)}</small></span>
          <span className="tile-chg">{quote.change_pct === null ? "—" : `${quote.change_pct.toFixed(2)}%`}</span>
          <span className="tile-last">{quote.last.toLocaleString(undefined, { maximumFractionDigits: 4 })}</span>
        </button>)}
      </div> : (data || error) && <p>Quotes are temporarily unavailable.</p>}
      {!marketId && Boolean(data?.missing?.length) && <p>{data?.missing?.join(", ")} awaiting quotes.</p>}
    </div>
  );
}
