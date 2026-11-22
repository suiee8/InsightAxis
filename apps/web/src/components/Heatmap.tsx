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
}

type Universe = "crypto" | "global";

function assetClassOf(symbol: string): WatchItem["assetClass"] {
  if (symbol.startsWith("^")) return "index";
  if (symbol.endsWith("=X")) return "forex";
  if (symbol.endsWith("=F")) return "commodity";
  return "equity";
}

/** Monochrome shading: brighter for gains, graphite for losses; classic mode uses green/red. */
function shade(chg: number | null, classic: boolean): { background: string; borderStyle?: string } {
  if (chg === null) return { background: "transparent", borderStyle: "dashed" };
  const k = Math.min(1, Math.abs(chg) / 5);
  if (classic) return { background: chg >= 0 ? `rgba(38,166,154,${0.08 + k * 0.42})` : `rgba(239,83,80,${0.08 + k * 0.42})` };
  return chg >= 0 ? { background: `rgba(241,245,251,${0.04 + k * 0.26})` } : { background: `rgba(120,128,140,${0.03 + k * 0.17})`, borderStyle: "dashed" };
}

export function Heatmap() {
  const [universe, setUniverse] = useState<Universe>("crypto");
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
  const open = (t: Tile): void => {
    const crypto = universe === "crypto";
    select({
      venue: t.venue,
      symbol: t.symbol,
      name: t.name,
      assetClass: crypto ? "crypto" : assetClassOf(t.symbol),
      marketType: crypto ? "spot" : t.symbol.endsWith("=F") ? "future" : "cash",
    });
    router.push("/");
  };

  return (
    <div>
      <div className="heat-tools">
        <div className="filter-list" role="group" aria-label="Heatmap universe">
          <button type="button" aria-pressed={universe === "crypto"} onClick={() => setUniverse("crypto")}>
            Crypto · top 30 by volume
          </button>
          <button type="button" aria-pressed={universe === "global"} onClick={() => setUniverse("global")}>
            Global markets
          </button>
        </div>
        <span className="count">
          {cur ? `${cur.delayed ? "Yahoo Finance, delayed" : "Binance spot, 24 h change"} · ${new Date(cur.at).toLocaleTimeString()}` : error ? `Unavailable (${error})` : "Loading…"}
        </span>
      </div>
      {cur ? (
        <div className="heatmap" role="list">
          {cur.tiles.map((t) => (
            <button
              key={`${t.venue}:${t.symbol}`}
              type="button"
              role="listitem"
              className="tile"
              style={shade(t.change_pct, colorMode === "classic")}
              onClick={() => open(t)}
              aria-label={`${t.name}: ${t.change_pct === null ? "no change data" : `${t.change_pct.toFixed(2)} percent`}. Open chart.`}
            >
              <span className="tile-name">{t.name}</span>
              <span className="tile-chg">{t.change_pct === null ? "—" : `${t.change_pct >= 0 ? "+" : ""}${t.change_pct.toFixed(2)}%`}</span>
              <span className="tile-last">{t.last.toLocaleString("en-US", { maximumFractionDigits: t.last >= 100 ? 2 : 5 })}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="empty">
          <p>{error ? `The heatmap is unavailable right now (${error}). It only shows real quotes.` : "Loading quotes…"}</p>
        </div>
      )}
      {cur?.missing.length ? <p className="count" style={{ marginTop: 8 }}>No quote right now for: {cur.missing.join(", ")}</p> : null}
    </div>
  );
}
