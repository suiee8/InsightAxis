"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { API_URL } from "@/lib/config";
import { useDashboard, type WatchItem } from "@/lib/dashboard-store";

interface Tile {
  venue: string;
  symbol: string;
  name: string;
  last: number;
  change_pct: number | null;
  volume_quote: number | null;
  delayed: boolean;
  asset_class?: WatchItem["assetClass"];
}

type Universe = "crypto" | "global" | "derivatives";
export type MarketClass = "crypto" | "equity" | "etf" | "forex" | "commodity" | "derivatives";
type HeatmapData = { tiles: Tile[]; fetched_at: number; missing?: string[] };
const PERPETUALS = {
  "binance:BTC/USDT:USDT": "Bitcoin perpetual · Binance",
  "bybit:BTC/USDT:USDT": "Bitcoin perpetual · Bybit",
  "bybit:ETH/USDT:USDT": "Ether perpetual · Bybit",
};
const EXCHANGE_FILTERS = [
  ["all", "All"], ["equity", "Stocks"], ["etf", "ETFs"], ["forex", "FX"], ["commodity", "Commodities"],
] as const;

/** Monochrome shading: brighter for gains, graphite for losses; classic mode uses green/red. */
function shade(chg: number | null, classic: boolean): { background: string; borderStyle?: string } {
  if (chg === null) return { background: "transparent", borderStyle: "dashed" };
  const k = Math.min(1, Math.abs(chg) / 5);
  if (classic) return { background: chg >= 0 ? `rgba(38,166,154,${0.08 + k * 0.42})` : `rgba(239,83,80,${0.08 + k * 0.42})` };
  return chg >= 0 ? { background: `rgba(241,245,251,${0.04 + k * 0.26})` } : { background: `rgba(120,128,140,${0.03 + k * 0.17})`, borderStyle: "dashed" };
}

export function Heatmap({ marketClass }: { marketClass?: MarketClass } = {}) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [tab, setTab] = useState<"crypto" | "global">("crypto");
  const universe: Universe = !marketClass ? tab : marketClass === "crypto" || marketClass === "derivatives" ? marketClass : "global";
  const [category, setCategory] = useState<(typeof EXCHANGE_FILTERS)[number][0]>("all");
  const [data, setData] = useState<Partial<Record<Universe, HeatmapData>>>({});
  const [errors, setErrors] = useState<Partial<Record<Universe, string>>>({});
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
    const load = async (): Promise<void> => {
      if (document.hidden || active) return;
      const controller = new AbortController();
      active = controller;
      try {
        const derivatives = universe === "derivatives";
        const ids = encodeURIComponent(Object.keys(PERPETUALS).join(","));
        const url = derivatives ? `/api/v1/quotes?ids=${ids}` : `/api/v1/heatmap?universe=${universe}`;
        const res = await fetch(`${API_URL}${url}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json() as HeatmapData & { quotes?: Record<string, Tile> };
        const result = derivatives ? {
          fetched_at: body.fetched_at,
          tiles: Object.entries(PERPETUALS).flatMap(([id, name]) => {
            const quote = body.quotes?.[id];
            return quote ? [{ ...quote, name, asset_class: "crypto" as const }] : [];
          }),
          missing: Object.entries(PERPETUALS).filter(([id]) => !body.quotes?.[id]).map(([, name]) => name),
        } : body;
        if (!controller.signal.aborted) {
          setData((previous) => ({ ...previous, [universe]: result }));
          setErrors((previous) => ({ ...previous, [universe]: undefined }));
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setErrors((previous) => ({ ...previous, [universe]: e instanceof Error ? e.message : "unavailable" }));
        }
      } finally {
        if (active === controller) active = undefined;
        if (!controller.signal.aborted) timer = window.setTimeout(() => void load(), 30_000);
      }
    };
    const visibilityChanged = (): void => {
      clearTimeout(timer);
      if (document.hidden) {
        active?.abort();
        active = undefined;
      } else {
        void load();
      }
    };
    void load();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      active?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [universe, visible]);

  const cur = data[universe];
  const error = errors[universe];
  const assetClass = marketClass ?? category;
  const tiles = cur?.tiles.filter((tile) => universe !== "global" || assetClass === "all" || tile.asset_class === assetClass) ?? [];
  const open = (t: Tile): void => {
    select({
      venue: t.venue,
      symbol: t.symbol,
      name: t.name,
      assetClass: t.asset_class ?? "crypto",
      marketType: universe === "derivatives" ? "perp" : "spot",
    });
    router.push("/");
  };

  return (
    <div ref={root}>
      <div className="heat-tools">
        {!marketClass && <div className="filter-list" role="group" aria-label="Heatmap universe">
          <button type="button" aria-pressed={universe === "crypto"} onClick={() => setTab("crypto")}>
            Crypto spot
          </button>
          <button type="button" aria-pressed={universe === "global"} onClick={() => setTab("global")}>
            Stocks, ETFs & more
          </button>
        </div>}
        <span className="count" role="status">
          {cur ? `${universe === "crypto" ? "Binance spot" : universe === "derivatives" ? "Linear perpetuals" : "Exchange markets"}, 24 h change · ${new Date(cur.fetched_at).toLocaleTimeString()}${error ? " · Refresh unavailable" : ""}` : error ? `Unavailable (${error})` : "Loading quotes…"}
        </span>
      </div>
      {!marketClass && universe === "global" ? (
        <div className="filter-list heat-classes" role="group" aria-label="Exchange asset class">
          {EXCHANGE_FILTERS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)}>{label}</button>
          ))}
        </div>
      ) : null}
      {cur && tiles.length ? (
        <div className="heatmap" role="list">
          {tiles.map((t) => (
            <button
              key={`${t.venue}:${t.symbol}`}
              type="button"
              role="listitem"
              className="tile"
              style={shade(t.change_pct, colorMode === "classic")}
              onClick={() => open(t)}
              aria-label={`${t.name}: ${t.change_pct === null ? "no change data" : `${t.change_pct.toFixed(2)} percent`}. Open chart.`}
            >
              <span className="tile-name">{t.name}<small>{t.symbol}</small></span>
              <span className="tile-chg">{t.change_pct === null ? "—" : `${t.change_pct >= 0 ? "+" : ""}${t.change_pct.toFixed(2)}%`}</span>
              <span className="tile-last">{t.last.toLocaleString("en-US", { maximumFractionDigits: t.last >= 100 ? 2 : 5 })}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="empty">
          <p>{cur ? "No exchange quotes in this category." : error ? "Quotes are temporarily unavailable." : "Loading quotes…"}</p>
        </div>
      )}
      {cur?.missing?.length && (!marketClass || universe === "derivatives") ? (
        <details className="heat-unavailable">
          <summary>{cur.missing.length} markets awaiting quotes</summary>
          <p>{cur.missing.join(", ")}</p>
        </details>
      ) : null}
    </div>
  );
}
