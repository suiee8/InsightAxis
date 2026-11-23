"use client";

import { specsFor } from "@insightaxis/indicators";
import type { DegreeId, EwState } from "@insightaxis/ew-engine";
import type { Layer, PatternEvent } from "@insightaxis/patterns";
import { topCandidate } from "@/lib/chart-engine/patterns-primitive";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createLightweightEngine, type LightweightEngine } from "@/lib/chart-engine/lightweight";
import type { ChartSync } from "@/lib/chart-engine/sync";
import { engineLayers, ewDegrees } from "@/lib/chart-engine/patterns-layers";
import { CHART_STYLES, SCALE_MODES } from "@/lib/chart-engine/types";
import { overlayKey, useVerdictOverlay } from "@/lib/verdict-overlay-store";
import { useDashboard, watchKey } from "@/lib/dashboard-store";
import type { Drawing, DrawingKind } from "@/lib/drawings/model";
import type { DrawingStore } from "@/lib/drawings/store";
import { useLiveQuote } from "@/lib/live-quote";
import { getMarketClient, useMarketStore, type VolumeProfileMsg } from "@/lib/market/client";
import { LatencyStats } from "@/lib/market/latency";
import { TIMEFRAMES, epochNow, streamKey, type Instrument, type StreamRef } from "@/lib/market/types";
import { Icon } from "../icons";
import { DrawingInfo } from "./DrawingInfo";
import { DrawingRail } from "./DrawingRail";
import { ClockSkewBadge, StreamBadge, venueLabel } from "./FeedBadge";
import { IndicatorPicker } from "./IndicatorPicker";
import { BookChip } from "./BookChip";
import { PatternPicker } from "./PatternPicker";
import { PatternList, type PatternView } from "./PatternList";

const DEFAULT_HISTORY = 2000;
const OLDER_PAGE = 5000;
const UTC_DAY = 86_400_000;

type LoadState =
  | { key: string; phase: "ready"; source: string; delayed: boolean; stale: boolean; hasMore: boolean; instrument: Instrument }
  | { key: string; phase: "error"; message: string; retryInMs: number };

/** What the React side needs from the drawing store, captured in a callback (never read from refs during render). */
interface DrawView {
  store: DrawingStore | null;
  selected: Drawing | null;
  canUndo: boolean;
  canRedo: boolean;
  count: number;
  tfMs: number;
  fmt(p: number): string;
}
const EMPTY_PATTERNS: PatternView = { counts: { swing: 0, structure: 0, sweep: 0, zone: 0, candle: 0, chart: 0 }, recent: [], elliott: [] };
const EMPTY_DRAW: DrawView = { store: null, selected: null, canUndo: false, canRedo: false, count: 0, tfMs: 60_000, fmt: (p) => String(p) };

function ProfileView({ mode, profile }: { mode: "visible" | "session" | "off"; profile: VolumeProfileMsg | null }) {
  const bins = profile?.bins ?? [];
  const maximum = Math.max(0, ...bins.map((bin) => bin.quantity));
  const format = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 10 });
  return (
    <section className="volume-profile" aria-label="Observed trade volume profile">
      <h3>{mode === "session" ? "UTC session volume profile" : "Visible range volume profile"}</h3>
      <p>Observed trades only, up to the latest 20,000 captured while the profile is on. Earlier trades and gaps in the feed are unavailable.</p>
      {!profile?.supported || !bins.length ? (
        <p role="status">{!profile ? "Waiting for trade observations…" : !profile.supported ? "Trade-level data is unavailable for this feed." : "No recorded trades in this range."}</p>
      ) : (
        <ol>
          {[...bins].reverse().filter((bin) => bin.quantity > 0).map((bin) => {
            const price = bin.low === bin.high ? format(bin.low) : `${format(bin.low)} to ${format(bin.high)}`;
            return (
              <li key={bin.low}>
                <span>{price}</span>
                <meter min={0} max={maximum} value={bin.quantity} aria-label={`Trade size at ${price}`} />
                <span>{format(bin.quantity)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

interface Stats {
  p50: number | null;
  p95: number | null;
  n: number;
  bars: number;
  stride: number;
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
      drawings(): unknown[];
      ew(): { snapshots: Record<string, { index: number; candidates: { id: string; type: string; status: string; waves: string; score: number; points: { label: string; price: number }[]; rules: { id: string; kind: string; pass: boolean; value: number }[]; invalidation: { price: number; side: string } }[] }>; invalidated: Record<string, unknown> };
      indicator(id: string, output: string, fromEnd: number): { t: number; v: number } | null;
      book(): { reading: { obi: number; bid: number; ask: number; levels: number }; at: number; series: number[] } | null;
      /** Pattern event counts per layer and the ids held (for checks that earlier events never change). */
      patterns(): { counts: Record<string, number>; ids: string[] };
      project(t: number, p: number): { x: number; y: number } | null;
      unproject(x: number, y: number): { t: number; p: number } | null;
      overlayItems(): number;
      priceScaleMode(): number;
      lastBar(): { t: number; c: number; h: number; l: number } | null;
    };
  }
}

/** `?bars=N` preloads N bars of history (benchmarks); otherwise DEFAULT_HISTORY. */
/** Counts per layer and the newest events of the layers that are switched on. */
function summarize(book: import("@insightaxis/patterns").PatternBook, layers: ReadonlySet<Layer>, ew: EwState, degrees: ReadonlySet<DegreeId>): PatternView {
  const list: PatternEvent[] = book.recent([...layers].filter((l) => l !== "swing"), 12);
  const counts = book.counts();
  const elliott = (["major", "intermediate", "minor"] as const).filter((d) => degrees.has(d)).map((d) => ({ degree: d, top: topCandidate(ew, d), alternatives: ew.snapshots[d]?.candidates.length ?? 0 }));
  return { counts, recent: list, elliott };
}

function historyBars(): number {
  if (typeof window === "undefined") return DEFAULT_HISTORY;
  const n = Number(new URLSearchParams(window.location.search).get("bars"));
  return Number.isFinite(n) && n >= 50 ? Math.min(250_000, Math.floor(n)) : DEFAULT_HISTORY;
}

export function ChartPanel({ sync }: { sync?: ChartSync }) {
  const selected = useDashboard((s) => s.selected);
  const watchlist = useDashboard((s) => s.watchlist);
  const tf = useDashboard((s) => s.tf);
  const style = useDashboard((s) => s.style);
  const colorMode = useDashboard((s) => s.colorMode);
  const scaleMode = useDashboard((s) => s.scaleMode);
  const ov = useVerdictOverlay();
  const indicators = useDashboard((s) => s.indicators);
  const patternLayers = useDashboard((s) => s.patternLayers);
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
  const [comparisonKey, setComparisonKey] = useState("");
  const [comparisonStatus, setComparisonStatus] = useState<{ key: string; message: string } | null>(null);
  const [profileMode, setProfileMode] = useState<"off" | "visible" | "session">("off");
  const [profile, setProfile] = useState<VolumeProfileMsg | null>(null);
  const profileRange = useRef<VolumeProfileMsg["range"] | null>(null);
  const [tool, setTool] = useState<DrawingKind | null>(null);
  const [patterns, setPatterns] = useState<PatternView>(EMPTY_PATTERNS);
  const [draw, setDraw] = useState<DrawView>(EMPTY_DRAW);
  const [textAsk, setTextAsk] = useState<{ x: number; y: number; resolve(v: string | null): void } | null>(null);
  const openedWith = useRef<string>("");
  const live = useLiveQuote((s) => (s.key === key ? s.last : null));
  const [stats, setStats] = useState<Stats>({ p50: null, p95: null, n: 0, bars: 0, stride: 1 });
  const current = load?.key === key ? load : null;
  const inst = current?.phase === "ready" ? current.instrument : null;
  const comparisonReady = current?.phase === "ready";
  const comparison = watchlist.find((item) => watchKey(item) === comparisonKey && watchKey(item) !== watchKey(selected));
  const comparisonVenue = comparison?.venue;
  const comparisonSymbol = comparison?.symbol;
  const comparisonStream = comparison && streamKey({ venue: comparison.venue, symbol: comparison.symbol, tf });
  const profileEnabled = profileMode !== "off";

  // Engine lifecycle (one chart per panel; style and colors are applied incrementally).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const { style: s, colorMode: c, scaleMode: sm } = useDashboard.getState();
    const engine = createLightweightEngine(host, { style: s, colorMode: c, scaleMode: sm });
    engineRef.current = engine;
    engine.setToolListener(setTool);
    engine.setPatternListener(() => setPatterns(summarize(engine.patternBook, engineLayers(useDashboard.getState().patternLayers), engine.ewState, ewDegrees(useDashboard.getState().patternLayers))));
    engine.setPatternLayers(engineLayers(useDashboard.getState().patternLayers));
    engine.setEwDegrees(ewDegrees(useDashboard.getState().patternLayers));
    engine.setTextPrompt((at) => new Promise((resolve) => setTextAsk({ ...at, resolve })));
    const ds = engine.drawStore;
    const offStore = ds.subscribe(() =>
      setDraw({
        store: ds,
        selected: ds.selected ? (ds.get(ds.selected) ?? null) : null,
        canUndo: ds.canUndo,
        canRedo: ds.canRedo,
        count: ds.list.length,
        tfMs: engine.timeframeMs(),
        fmt: (p) => engine.formatPrice(p),
      }),
    );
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
      drawings: () => structuredClone([...engine.drawStore.list]),
      ew: () => structuredClone(engine.ewState),
      indicator: (id, output, fromEnd) => engine.indicatorAt(id, output, fromEnd),
      book: () => {
        const { selected: sel, tf: t } = useDashboard.getState();
        return useMarketStore.getState().books[streamKey({ venue: sel.venue, symbol: sel.symbol, tf: t })] ?? null;
      },
      patterns: () => {
        const ids: string[] = [];
        for (const l of ["swing", "structure", "sweep", "zone", "candle", "chart"] as const) for (const e of engine.patternBook.layer(l)) ids.push(e.id);
        return { counts: engine.patternBook.counts(), ids };
      },
      project: (t, p) => engine.project(t, p),
      overlayItems: () => engine.overlayItems(),
      priceScaleMode: () => engine.priceScaleMode(),
      unproject: (x, y) => engine.unproject(x, y),
      lastBar: () => engine.lastBar(),
      loadOlder: () => {
        const { selected: sel, tf: t } = useDashboard.getState();
        getMarketClient().loadOlder(streamKey({ venue: sel.venue, symbol: sel.symbol, tf: t }), OLDER_PAGE);
      },
    };
    return () => {
      offStore();
      engine.destroy();
      engineRef.current = null;
      delete window.__insightaxis;
    };
  }, []);

  useEffect(() => engineRef.current?.setStyle(style), [style]);
  useEffect(() => {
    const engine = engineRef.current;
    const host = hostRef.current;
    if (engine && host && sync) return sync.attach(engine, host);
  }, [sync]);
  useEffect(() => engineRef.current?.setColorMode(colorMode), [colorMode]);
  useEffect(() => engineRef.current?.setScaleMode(scaleMode), [scaleMode]);
  // The verdict overlay is drawn only on the market and timeframe it was made for.
  const ovKey = overlayKey(venue, symbol, tf);
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    if (!ov.on || ov.key !== ovKey) e.setOverlay(null);
    else e.setOverlay({ items: ov.items.filter((i) => !ov.hidden.includes(i.id)), from: ov.from });
  }, [ov.on, ov.key, ov.items, ov.hidden, ov.from, ovKey]);
  useEffect(() => {
    engineRef.current?.setPatternLayers(engineLayers(patternLayers));
    engineRef.current?.setEwDegrees(ewDegrees(patternLayers));
  }, [patternLayers]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !comparisonReady || !comparisonVenue || !comparisonSymbol || !comparisonStream) return;
    const close = getMarketClient().open({ venue: comparisonVenue, symbol: comparisonSymbol, tf }, specsFor(useDashboard.getState().indicators), DEFAULT_HISTORY, {
      onSnapshot: (m) => {
        const values = new Map<number, number>();
        m.bars.t.forEach((time, i) => values.set(time, m.bars.c[i] as number));
        const aligned = engine.setComparison(comparisonSymbol, values);
        setComparisonStatus({ key: comparisonStream, message: aligned ? `${comparisonSymbol} rebased to the primary price at the first common candle.` : "No overlapping comparison candles available." });
      },
      onUpdates: (m) => {
        for (const { bar } of m.updates) engine.updateComparison(bar.t, bar.c);
      },
      onHistoryError: (m) => setComparisonStatus({ key: comparisonStream, message: m.message }),
    });
    return () => {
      close();
      engine.clearComparison();
    };
  }, [comparisonReady, comparisonVenue, comparisonSymbol, comparisonStream, tf, venue, symbol]);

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
    const specKeys = useDashboard.getState().indicators;
    openedWith.current = specKeys.join("|");
    const close = client.open({ venue, symbol, tf }, specsFor(specKeys), historyBars(), {
      onSnapshot: (m) => {
        engineRef.current?.setSnapshot({
          symbol,
          timeframe: tf,
          bars: m.bars,
          meta: m.meta,
          columns: m.columns,
          ind: m.ind,
          prepended: m.prepended,
          keepView: m.keepView,
          patterns: m.patterns,
          ew: m.ew,
          drawingKey: `${venue}:${symbol}`,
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
      onPatterns: (m) => engineRef.current?.setPatterns(m.events, m.reset),
      onEw: (m) => engineRef.current?.setEw(m.state, m.events),
      onVolumeProfile: (m) => {
        const range = profileRange.current;
        if (range?.from === m.range.from && range.to === m.range.to) setProfile(m);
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
    if (!profileEnabled) return;
    return () => getMarketClient().volumeProfile(key, null);
  }, [key, profileEnabled]);

  useEffect(() => {
    if (profileMode === "off") return;
    const request = () => {
      const now = Date.now();
      const range = profileMode === "session"
        ? { from: Math.floor(now / UTC_DAY) * UTC_DAY, to: now }
        : engineRef.current?.visibleTimeRange();
      if (!range) return;
      profileRange.current = range;
      getMarketClient().volumeProfile(key, range);
    };
    request();
    const timer = setInterval(request, 750);
    return () => {
      clearInterval(timer);
      profileRange.current = null;
    };
  }, [key, profileMode]);

  // Indicator picker: recompute indicators in the worker without reloading history.
  useEffect(() => {
    const sig = indicators.join("|");
    if (sig === openedWith.current) return;
    openedWith.current = sig;
    getMarketClient().setSpecs(key, specsFor(indicators));
  }, [indicators, key]);

  useEffect(() => {
    const id = setInterval(() => {
      const l = latency.current;
      const engine = engineRef.current;
      setStats({ p50: l.percentile(0.5), p95: l.percentile(0.95), n: l.total, bars: engine?.barCount() ?? 0, stride: engine?.viewInfo().stride ?? 1 });
    }, 500);
    return () => clearInterval(id);
  }, []);

  const { store, selected: selectedDrawing } = draw;

  const chooseTool = (t: DrawingKind | null): void => {
    engineRef.current?.drawController.setTool(t);
    hostRef.current?.focus({ preventScroll: true });
  };

  const submitText = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get("label") ?? "");
    textAsk?.resolve(value);
    setTextAsk(null);
    hostRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (engineRef.current?.drawController.handleKey(e.nativeEvent)) {
      e.preventDefault();
      return;
    }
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
          <span className="tool-sep" aria-hidden="true" />
          <div className="filter-list" role="group" aria-label="Price scale">
            {SCALE_MODES.map((m) => (
              <button key={m.id} type="button" data-scale={m.id} aria-pressed={m.id === scaleMode} onClick={() => setPrefs({ scaleMode: m.id })} title={m.title}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
        <div className="tool-groups">
          <IndicatorPicker />
          <PatternPicker />
          <select className="chart-compare" aria-label="Compare symbol" value={comparison ? comparisonKey : ""} onChange={(event) => {
            setComparisonKey(event.currentTarget.value);
            setComparisonStatus(null);
          }}>
            <option value="">Compare symbol</option>
            {watchlist.filter((item) => watchKey(item) !== watchKey(selected)).map((item) => (
              <option value={watchKey(item)} key={watchKey(item)}>{item.symbol} · {venueLabel(item.venue)}</option>
            ))}
          </select>
          <select className="chart-compare" aria-label="Volume profile" value={profileMode} onChange={(event) => {
            setProfileMode(event.currentTarget.value as typeof profileMode);
            setProfile(null);
          }}>
            <option value="off">Volume profile off</option>
            <option value="visible">Visible range profile</option>
            <option value="session">UTC session profile</option>
          </select>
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
      {comparisonStream ? <p className="comparison-status" role="status">{comparisonStatus?.key === comparisonStream ? comparisonStatus.message : "Loading comparison…"}</p> : null}
      {profileEnabled ? <ProfileView mode={profileMode} profile={profile?.key === key ? profile : null} /> : null}

      {selectedDrawing ? (
        <DrawingInfo
          key={selectedDrawing.id}
          drawing={selectedDrawing}
          last={live}
          tfMs={draw.tfMs}
          fmt={draw.fmt}
          onRemove={() => store?.remove(selectedDrawing.id)}
        />
      ) : null}

      <div className="chart-body">
        <DrawingRail
          tool={tool}
          onTool={chooseTool}
          canUndo={draw.canUndo}
          canRedo={draw.canRedo}
          count={draw.count}
          onUndo={() => store?.undo()}
          onRedo={() => store?.redo()}
          onClear={() => store?.clear()}
        />
        <div className="chart-stage">
          <div
            className="chart-host"
            ref={hostRef}
            tabIndex={0}
            role="group"
            aria-roledescription="interactive chart"
            aria-label={`${symbol} ${tf} price chart with volume and ${indicators.length} indicator${indicators.length === 1 ? "" : "s"}. Arrow keys pan, plus and minus zoom, Home returns to the latest bar. Escape cancels a drawing, Delete removes the selected one.`}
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
          {textAsk ? (
            <form className="draw-prompt" style={{ left: Math.max(4, textAsk.x), top: Math.max(4, textAsk.y - 14) }} onSubmit={submitText}>
              <input
                name="label"
                autoFocus
                maxLength={200}
                placeholder="Label"
                aria-label="Drawing label"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    textAsk.resolve(null);
                    setTextAsk(null);
                  }
                }}
              />
              <button type="submit">Add</button>
            </form>
          ) : null}
        </div>
      </div>

      {patternLayers.length > 0 ? <PatternList view={patterns} fmt={draw.fmt} /> : null}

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
        {inst?.asset_class === "crypto" ? <BookChip streamKey={key} hasDepth={venue === "binance" && selected.marketType === "spot"} /> : null}
        <span>
          last update <b>{age === null ? "—" : age < 120 ? `${age.toFixed(1)} s` : `${Math.round(age / 60)} min`}</b>
        </span>
        <span>
          bars <b>{stats.bars.toLocaleString("en-US")}</b>
          {stats.stride > 1 ? <span title="Candles show combined OHLC and volume. Indicator lines sample the last bar in each group. Zoom in for individual markers."> · overview, up to {stats.stride} candles per point</span> : null}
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
