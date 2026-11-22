"use client";

import type { IndicatorSpec } from "@insightaxis/indicators";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createLightweightEngine, type LightweightEngine } from "@/lib/chart-engine/lightweight";
import { CHART_STYLES } from "@/lib/chart-engine/types";
import { useDashboard } from "@/lib/dashboard-store";
import { useLiveQuote } from "@/lib/live-quote";
import { getMarketClient, useMarketStore } from "@/lib/market/client";
import { LatencyStats } from "@/lib/market/latency";
import { TIMEFRAMES, epochNow, streamKey, type Instrument, type StreamRef } from "@/lib/market/types";
import { Icon } from "../icons";
import { ClockSkewBadge, StreamBadge, venueLabel } from "./FeedBadge";

/** Phase 1 default set: one low-lag overlay and two oscillators (+ Heikin-Ashi for the HA style). */
const SPECS: IndicatorSpec[] = [
  { kind: "hma", period: 21 },
  { kind: "rsi", period: 14 },
  { kind: "macd", fast: 12, slow: 26, signal: 9 },
  { kind: "ha" },
];
const DEFAULT_HISTORY = 2000;
const OLDER_PAGE = 5000;

type LoadState =
  | { key: string; phase: "ready"; source: string; delayed: boolean; stale: boolean; hasMore: boolean; instrument: Instrument }
  | { key: string; phase: "error"; message: string; retryInMs: number };

interface Stats {
  p50: number | null;
  p95: number | null;
  n: number;
  bars: number;
}

declare global {
  interface Window {
    /** Read-only metrics hook for automated checks (no secrets; counts and timings only). */
    __insightaxis?: {
      tickToPixel(): { p50: number | null; p95: number | null; max: number | null; n: number };
      bars(): number;
      feed(): unknown;
      stream(): unknown;
      loadOlder(): void;
      /** Stream key of the last snapshot drawn on the chart. */
      loaded(): string | null;
      clock(): unknown;
      counters(): Record<string, number>;
      resetLatency(): void;
    };
  }
}

/** `?bars=N` preloads N bars of history (benchmarks); otherwise DEFAULT_HISTORY. */
function historyBars(): number {
  if (typeof window === "undefined") return DEFAULT_HISTORY;
  const n = Number(new URLSearchParams(window.location.search).get("bars"));
  return Number.isFinite(n) && n >= 50 ? Math.min(250_000, Math.floor(n)) : DEFAULT_HISTORY;
}

export function ChartPanel() {
  const selected = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const style = useDashboard((s) => s.style);
  const colorMode = useDashboard((s) => s.colorMode);
  const setPrefs = useDashboard((s) => s.set);
  const { venue, symbol } = selected;
  const ref: StreamRef = { venue, symbol, tf };
  const key = streamKey(ref);
  const stream = useMarketStore((s) => s.streams[key]);
  const feeds = useMarketStore((s) => s.feeds);
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<LightweightEngine | null>(null);
  const latency = useRef(new LatencyStats(2048));
  const loadedKey = useRef<string | null>(null);
  const [load, setLoad] = useState<LoadState | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  const [stats, setStats] = useState<Stats>({ p50: null, p95: null, n: 0, bars: 0 });
  const current = load?.key === key ? load : null;
  const inst = current?.phase === "ready" ? current.instrument : null;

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
      feed: () => useMarketStore.getState().feeds,
      stream: () => {
        const { selected: sel, tf: t } = useDashboard.getState();
        return useMarketStore.getState().streams[streamKey({ venue: sel.venue, symbol: sel.symbol, tf: t })];
      },
      loaded: () => loadedKey.current,
      clock: () => useMarketStore.getState().clock,
      counters: () => ({ ...engine.counters, ...engine.viewInfo() }),
      resetLatency: () => stats.reset(),
      loadOlder: () => {
        const { selected: sel, tf: t } = useDashboard.getState();
        getMarketClient().loadOlder(streamKey({ venue: sel.venue, symbol: sel.symbol, tf: t }), OLDER_PAGE);
      },
    };
    return () => {
      engine.destroy();
      engineRef.current = null;
      delete window.__insightaxis;
    };
  }, []);

  useEffect(() => engineRef.current?.setStyle(style), [style]);
  useEffect(() => engineRef.current?.setColorMode(colorMode), [colorMode]);

  // Stream lifecycle: history from the API; live bars direct from the exchange or via the relay.
  useEffect(() => {
    const k = streamKey({ venue, symbol, tf });
    const pending: number[] = [];
    let raf = 0;
    const client = getMarketClient();
    const engine = engineRef.current;
    engine?.onNearStart(() => {
      setOlderBusy(true);
      client.loadOlder(k, OLDER_PAGE);
    });
    const close = client.open({ venue, symbol, tf }, SPECS, historyBars(), {
      onSnapshot: (m) => {
        engineRef.current?.setSnapshot({
          symbol,
          timeframe: tf,
          bars: m.bars,
          meta: m.meta,
          columns: m.columns,
          ind: m.ind,
          prepended: m.prepended,
          precision: m.instrument.price_precision ?? null,
        });
        if (m.prepended === 0) latency.current.reset();
        loadedKey.current = k;
        setLoad({ key: k, phase: "ready", source: m.source, delayed: m.delayed, stale: m.stale, hasMore: m.hasMore, instrument: m.instrument });
        const last = m.bars.c.at(-1);
        if (last !== undefined) useLiveQuote.getState().set(k, last);
      },
      onUpdates: (m) => {
        const eng = engineRef.current;
        if (!eng) return;
        const drawnNow = eng.applyUpdates(m.updates);
        const last = m.updates.at(-1);
        if (last) useLiveQuote.getState().set(k, last.bar.c);
        // Messages buffered during a history fetch are drawn but not counted as live latency.
        if (m.replay || !drawnNow) return;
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
      onOlderDone: (m) => {
        setOlderBusy(false);
        setLoad((l) => (l && l.key === k && l.phase === "ready" ? { ...l, hasMore: m.hasMore } : l));
        if (m.hasMore && (m.added === 0 || m.error)) setTimeout(() => engineRef.current?.rearmNearStart(), 5000);
      },
    });
    return () => {
      close();
      cancelAnimationFrame(raf);
    };
  }, [venue, symbol, tf]);

  useEffect(() => {
    const id = setInterval(() => {
      const l = latency.current;
      setStats({ p50: l.percentile(0.5), p95: l.percentile(0.95), n: l.total, bars: engineRef.current?.barCount() ?? 0 });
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
      a.download = `insightaxis-${symbol.replace(/[^A-Za-z0-9]+/g, "")}-${tf}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "")}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, "image/png");
  };

  const ms = (x: number | null | undefined): string => (x === null || x === undefined ? "—" : `${x < 10 ? x.toFixed(1) : Math.round(x)} ms`);
  const transport = stream?.transport ?? inst?.transport ?? "direct";
  const feedId = transport === "direct" ? (venue === "bybit" ? (selected.marketType === "perp" ? "bybit-linear" : "bybit-spot") : venue) : "relay";
  const feed = feeds[feedId];
  const supported = inst?.timeframes;
  const age = stream?.lastUpdateAt ? (epochNow() - stream.lastUpdateAt) / 1000 : null;

  return (
    <section className="panel chart-panel" aria-label={`${symbol} chart`}>
      <div className="chart-toolbar">
        <div className="tool-groups">
          <div className="filter-list" role="group" aria-label="Timeframe">
            {TIMEFRAMES.map((t) => {
              const off = supported ? !supported.includes(t) : false;
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={t === tf}
                  disabled={off}
                  title={off ? `${venueLabel(venue)} does not offer ${t} bars for this instrument` : undefined}
                  onClick={() => setPrefs({ tf: t })}
                >
                  {t === "1d" ? "1D" : t}
                </button>
              );
            })}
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
                  {current.message}.{" "}
                  {current.retryInMs > 0
                    ? `Retrying in ${Math.round(current.retryInMs / 1000)} s. Nothing is drawn until real history arrives.`
                    : "Pick another timeframe or symbol."}
                </p>
              </div>
            ) : (
              <div className="empty" aria-live="polite">
                <Icon name="cube" />
                <h3>Loading {symbol}</h3>
                <p>History from the InsightAxis API, live data from {venueLabel(venue)}.</p>
              </div>
            )}
          </div>
        ) : null}
        {olderBusy ? (
          <span className="chart-note" aria-live="polite">
            Loading older bars…
          </span>
        ) : null}
      </div>

      <div className="chart-status" aria-label="Feed status">
        <StreamBadge streamKey={key} venue={venue} />
        <ClockSkewBadge venue={venue} />
        <span>
          {venueLabel(venue)} ·{" "}
          <b>{transport === "direct" ? "browser-direct" : transport === "relay" ? "via relay" : "polled, delayed"}</b>
        </span>
        {transport !== "poll" ? (
          <span title="WebSocket message received in the browser until the frame containing it finished drawing">
            tick→pixel <b>p50 {ms(stats.p50)}</b> · <b>p95 {ms(stats.p95)}</b> <span>({stats.n})</span>
          </span>
        ) : null}
        {feed ? (
          <span
            title={
              transport === "direct"
                ? "Receipt time minus exchange event time, corrected for the measured clock offset"
                : "Relay send time to browser receipt, corrected for the measured clock offset"
            }
          >
            {transport === "direct" ? "exchange→browser" : "relay→browser"} <b>{ms(feed.exchToBrowserMs)}</b>
          </span>
        ) : null}
        <span>
          last update <b>{age === null ? "—" : age < 120 ? `${age.toFixed(1)} s` : `${Math.round(age / 60)} min`}</b>
        </span>
        <span>
          bars <b>{stats.bars.toLocaleString("en-US")}</b>
          {current?.phase === "ready" ? (
            <>
              {" "}
              · history <b>{current.source}</b>
              {current.stale ? <b> (stored copy)</b> : null}
              {current.hasMore ? null : <span> · start of history</span>}
            </>
          ) : null}
        </span>
      </div>
    </section>
  );
}
