"use client";

import type { IndicatorSpec } from "@insightaxis/indicators";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createLightweightEngine, type LightweightEngine } from "@/lib/chart-engine/lightweight";
import { CHART_STYLES } from "@/lib/chart-engine/types";
import { useDashboard } from "@/lib/dashboard-store";
import { useLiveQuote } from "@/lib/live-quote";
import { getMarketClient, useMarketStore } from "@/lib/market/client";
import { LatencyStats } from "@/lib/market/latency";
import { TIMEFRAMES, epochNow, streamKey, type StreamRef } from "@/lib/market/types";
import { Icon } from "../icons";
import { FeedBadge } from "./FeedBadge";

/** Phase 1 default set: one low-lag overlay and two oscillators (+ Heikin-Ashi for the HA style). */
const SPECS: IndicatorSpec[] = [
  { kind: "hma", period: 21 },
  { kind: "rsi", period: 14 },
  { kind: "macd", fast: 12, slow: 26, signal: 9 },
  { kind: "ha" },
];
const HISTORY_LIMIT = 1000;

type LoadState =
  | { key: string; phase: "ready"; source: string; delayed: boolean; bars: number }
  | { key: string; phase: "error"; message: string; retryInMs: number };

interface Stats {
  p50: number | null;
  p95: number | null;
  n: number;
  lastAgo: number | null;
  bars: number;
}

declare global {
  interface Window {
    /** Read-only metrics hook for automated checks (no secrets, no market data beyond counts). */
    __insightaxis?: {
      tickToPixel(): { p50: number | null; p95: number | null; max: number | null; n: number };
      bars(): number;
      feed(): unknown;
    };
  }
}

export function ChartPanel() {
  const symbol = useDashboard((s) => s.symbol);
  const tf = useDashboard((s) => s.tf);
  const style = useDashboard((s) => s.style);
  const colorMode = useDashboard((s) => s.colorMode);
  const setPrefs = useDashboard((s) => s.set);
  const exchLag = useMarketStore((s) => s.feed?.exchToBrowserMs ?? null);
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<LightweightEngine | null>(null);
  const latency = useRef(new LatencyStats(2048));
  const lastRecv = useRef(0);
  const [load, setLoad] = useState<LoadState | null>(null);
  const [stats, setStats] = useState<Stats>({ p50: null, p95: null, n: 0, lastAgo: null, bars: 0 });
  const ref: StreamRef = { venue: "binance", symbol, tf };
  const key = streamKey(ref);
  const current = load?.key === key ? load : null;

  // Engine lifecycle (one chart per panel; style and colors are applied incrementally).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const { style: s, colorMode: c } = useDashboard.getState();
    const engine = createLightweightEngine(host, { style: s, colorMode: c }) as LightweightEngine;
    engineRef.current = engine;
    const stats = latency.current;
    window.__insightaxis = {
      tickToPixel: () => ({ p50: stats.percentile(0.5), p95: stats.percentile(0.95), max: stats.percentile(1), n: stats.count }),
      bars: () => engine.barCount(),
      feed: () => useMarketStore.getState().feed,
    };
    return () => {
      engine.destroy();
      engineRef.current = null;
      delete window.__insightaxis;
    };
  }, []);

  useEffect(() => engineRef.current?.setStyle(style), [style]);
  useEffect(() => engineRef.current?.setColorMode(colorMode), [colorMode]);

  // Stream lifecycle: history from the backend, live bars straight from the exchange (worker).
  useEffect(() => {
    const k = streamKey({ venue: "binance", symbol, tf });
    const pending: number[] = [];
    let raf = 0;
    const close = getMarketClient().open({ venue: "binance", symbol, tf }, SPECS, HISTORY_LIMIT, {
      onSnapshot: (m) => {
        engineRef.current?.setSnapshot({ symbol, timeframe: tf, bars: m.bars, meta: m.meta, columns: m.columns, ind: m.ind });
        latency.current.reset();
        setLoad({ key: k, phase: "ready", source: m.source, delayed: m.delayed, bars: m.bars.t.length });
        const last = m.bars.c.at(-1);
        if (last !== undefined) useLiveQuote.getState().set(k, last);
      },
      onUpdates: (m) => {
        const engine = engineRef.current;
        if (!engine) return;
        engine.applyUpdates(m.updates);
        const last = m.updates.at(-1);
        if (last) useLiveQuote.getState().set(k, last.bar.c);
        // Messages buffered during the history fetch are drawn but not counted as live latency.
        if (m.replay) return;
        lastRecv.current = m.recvAt;
        // Tick-to-pixel: Lightweight Charts draws in the rAF it scheduled inside update();
        // this callback is registered after it, so it runs once that frame's drawing is done.
        pending.push(m.recvAt);
        if (!raf) {
          raf = requestAnimationFrame(() => {
            raf = 0;
            const now = epochNow();
            for (const r of pending) latency.current.add(now - r);
            pending.length = 0;
          });
        }
      },
      onHistoryError: (m) => setLoad({ key: k, phase: "error", message: m.message, retryInMs: m.retryInMs }),
    });
    return () => {
      close();
      cancelAnimationFrame(raf);
    };
  }, [symbol, tf]);

  useEffect(() => {
    const id = setInterval(() => {
      const l = latency.current;
      setStats({
        p50: l.percentile(0.5),
        p95: l.percentile(0.95),
        n: l.total,
        lastAgo: lastRecv.current ? (epochNow() - lastRecv.current) / 1000 : null,
        bars: engineRef.current?.barCount() ?? 0,
      });
    }, 500);
    return () => clearInterval(id);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const map: Record<string, Parameters<LightweightEngine["keyboard"]>[0]> = {
      ArrowLeft: "left",
      ArrowRight: "right",
      "+": "zoomIn",
      "=": "zoomIn",
      "-": "zoomOut",
      Home: "reset",
    };
    const action = map[e.key];
    if (!action) return;
    e.preventDefault();
    engineRef.current?.keyboard(action);
  };

  const exportPng = (): void => {
    const canvas = engineRef.current?.screenshot();
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `insightaxis-${symbol.replace("/", "")}-${tf}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "")}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, "image/png");
  };

  const ms = (x: number | null): string => (x === null ? "—" : `${x < 10 ? x.toFixed(1) : Math.round(x)} ms`);

  return (
    <section className="panel chart-panel" aria-label={`${symbol} chart`}>
      <div className="chart-toolbar">
        <div className="tool-groups">
          <div className="filter-list" role="group" aria-label="Timeframe">
            {TIMEFRAMES.map((t) => (
              <button key={t} type="button" aria-pressed={t === tf} onClick={() => setPrefs({ tf: t })}>
                {t === "1d" ? "1D" : t}
              </button>
            ))}
          </div>
          <span className="tool-sep" aria-hidden="true" />
          <div className="filter-list" role="group" aria-label="Chart style">
            {CHART_STYLES.map((s) => (
              <button key={s.id} type="button" aria-pressed={s.id === style} onClick={() => setPrefs({ style: s.id })}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="tool-groups">
          <div className="filter-list" role="group" aria-label="Candle colors">
            <button type="button" aria-pressed={colorMode === "mono"} onClick={() => setPrefs({ colorMode: "mono" })} title="Luminous white up, graphite down">
              Mono
            </button>
            <button type="button" aria-pressed={colorMode === "classic"} onClick={() => setPrefs({ colorMode: "classic" })} title="Green up, red down">
              Classic
            </button>
          </div>
          <button type="button" className="tool" onClick={exportPng} aria-label="Export chart as PNG" title="Export PNG">
            <Icon name="download" />
          </button>
        </div>
      </div>

      <div
        className="chart-host"
        ref={hostRef}
        tabIndex={0}
        role="group"
        aria-roledescription="interactive chart"
        aria-label={`${symbol} ${tf} price chart with volume, HMA 21, RSI 14 and MACD 12 26 9. Arrow keys pan, plus and minus zoom, Home returns to the latest bar.`}
        onKeyDown={onKeyDown}
      >
        {current?.phase !== "ready" ? (
          <div className="chart-overlay">
            {current?.phase === "error" ? (
              <div className="empty" role="alert">
                <Icon name="pulse" />
                <h3>History unavailable</h3>
                <p>
                  {current.message}. Retrying in {Math.round(current.retryInMs / 1000)} s. Live prices are buffered meanwhile; nothing is drawn until real history
                  arrives.
                </p>
              </div>
            ) : (
              <div className="empty" aria-live="polite">
                <Icon name="cube" />
                <h3>Loading {symbol}</h3>
                <p>History from the API, live trades from Binance.</p>
              </div>
            )}
          </div>
        ) : null}
      </div>

      <div className="chart-status" aria-label="Feed status">
        <FeedBadge />
        <span>
          Live <b>Binance · browser-direct</b>
        </span>
        <span title="WebSocket message received in the browser until the frame containing it finished drawing">
          tick→pixel <b>p50 {ms(stats.p50)}</b> · <b>p95 {ms(stats.p95)}</b> <span>({stats.n})</span>
        </span>
        <span title="Receipt time minus Binance event time; includes any clock offset between your machine and Binance">
          exchange→browser <b>{ms(exchLag)}</b>
        </span>
        <span>
          last tick <b>{stats.lastAgo === null ? "—" : `${stats.lastAgo.toFixed(1)} s`}</b>
        </span>
        <span>
          bars <b>{stats.bars}</b>
          {current?.phase === "ready" ? (
            <>
              {" "}
              · history <b>{current.source}</b>
              {current.delayed ? <b> (delayed)</b> : null}
            </>
          ) : null}
        </span>
      </div>
    </section>
  );
}
