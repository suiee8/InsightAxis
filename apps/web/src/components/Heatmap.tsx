"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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

type Universe = "crypto" | "global";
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

export function Heatmap() {
  const [universe, setUniverse] = useState<Universe>("crypto");
  const [category, setCategory] = useState<(typeof EXCHANGE_FILTERS)[number][0]>("all");
  const [data, setData] = useState<{ u: Universe; tiles: Tile[]; delayed: boolean; at: number; missing: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const select = useDashboard((s) => s.select);
  const colorMode = useDashboard((s) => s.colorMode);
  const router = useRouter();

  useEffect(() => {
    void useDashboard.persist.rehydrate();
  }, []);

  useEffect(() => {
    let stop = false;
    const load = async (): Promise<void> => {
      try {
        const res = await fetch(`${API_URL}/api/v1/heatmap?universe=${universe}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { tiles: Tile[]; delayed: boolean; fetched_at: number; missing?: string[] };
        if (!stop) {
          setData({ u: universe, tiles: body.tiles, delayed: body.delayed, at: body.fetched_at, missing: body.missing ?? [] });
          setError(null);
        }
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : "unavailable");
      }
    };
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [universe]);

  const cur = data?.u === universe ? data : null;
  const tiles = cur?.tiles.filter((tile) => universe === "crypto" || category === "all" || tile.asset_class === category) ?? [];
  const open = (t: Tile): void => {
    select({
      venue: t.venue,
      symbol: t.symbol,
      name: t.name,
      assetClass: t.asset_class ?? "crypto",
      marketType: "spot",
    });
    router.push("/");
  };

  return (
    <div>
      <div className="heat-tools">
        <div className="filter-list" role="group" aria-label="Heatmap universe">
          <button type="button" aria-pressed={universe === "crypto"} onClick={() => setUniverse("crypto")}>
            Crypto spot
          </button>
          <button type="button" aria-pressed={universe === "global"} onClick={() => setUniverse("global")}>
            Stocks, ETFs & more
          </button>
        </div>
        <span className="count">
          {cur ? `${universe === "crypto" ? "Binance spot, 24 h change" : "Exchange markets, 24 h change"} · ${new Date(cur.at).toLocaleTimeString()}` : error ? `Unavailable (${error})` : "Loading…"}
        </span>
      </div>
      {universe === "global" ? (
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
      {cur?.missing.length ? (
        <details className="heat-unavailable">
          <summary>{cur.missing.length} markets awaiting quotes</summary>
          <p>{cur.missing.join(", ")}</p>
        </details>
      ) : null}
    </div>
  );
}
