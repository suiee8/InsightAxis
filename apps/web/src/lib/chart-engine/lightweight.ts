import type { Bar, IndicatorMeta } from "@insightaxis/indicators";
import {
  AreaSeries,
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  type AreaSeriesPartialOptions,
  type CandlestickSeriesPartialOptions,
  type IChartApi,
  type ISeriesApi,
  type LineSeriesPartialOptions,
  type LogicalRange,
  type MouseEventParams,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { BarUpdate } from "../market/types";
import { CHART_CHROME, PALETTES, type Palette } from "./theme";
import type { ChartEngine, ChartEngineFactory, ChartStyle, ColorMode, EngineInit, EngineSnapshot } from "./types";

const PANE = { price: 0, volume: 1, rsi: 2, macd: 3 } as const;
const STRETCH = [0.6, 0.12, 0.14, 0.14];
const INITIAL_VISIBLE_BARS = 180;
/**
 * Lightweight Charts rebuilds a series' full point list on every data change (O(N) per
 * series per tick), so the chart only receives a window of bars around the view. The full
 * history stays in this adapter's mirror arrays and the window follows panning and zooming.
 */
const MIN_WINDOW_MARGIN = 600;
const MAX_WINDOW_MARGIN = 20_000;
const INITIAL_WINDOW = 3_000;
/** Windows larger than this (zoomed far out) get live updates batched to one draw per second. */
const BATCH_ABOVE = 20_000;
const BATCH_MS = 1_000;

/** Diagnostics: bars on screen, bars handed to the chart, raw logical range, bar spacing. */
export interface ViewInfo {
  visible: number;
  window: number;
  rawFrom: number;
  rawTo: number;
  barSpacing: number;
}

type KeyAction = "left" | "right" | "zoomIn" | "zoomOut" | "reset";

export interface LightweightEngine extends ChartEngine {
  keyboard(action: KeyAction): void;
  rearmNearStart(): void;
  viewInfo(): ViewInfo;
  /** Call counters for diagnostics (full data loads vs incremental updates). */
  counters: Record<string, number>;
}

export const createLightweightEngine: ChartEngineFactory = (host, init) => new LwcEngine(host, init);

/** Smallest number of decimals (0..8) that represents every sampled value. */
export function inferPrecision(values: ArrayLike<number>, sample = 300): number {
  const start = Math.max(0, values.length - sample);
  for (let d = 0; d <= 8; d++) {
    const m = 10 ** d;
    let ok = true;
    for (let i = start; i < values.length && ok; i++) {
      const x = (values[i] as number) * m;
      if (Math.abs(x - Math.round(x)) > 1e-9 * Math.max(1, Math.abs(x))) ok = false;
    }
    if (ok) return d;
  }
  return 8;
}

const ts = (ms: number): UTCTimestamp => Math.floor(ms / 1000) as UTCTimestamp;

const two = (n: number): string => String(n).padStart(2, "0");
const MONTHS = new Intl.DateTimeFormat(undefined, { month: "short" });
const FULL_TIME = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function tickMark(time: Time, type: TickMarkType): string {
  const d = new Date((time as number) * 1000); // displayed in the viewer's local time zone
  switch (type) {
    case TickMarkType.Year:
      return String(d.getFullYear());
    case TickMarkType.Month:
      return MONTHS.format(d);
    case TickMarkType.DayOfMonth:
      return String(d.getDate());
    case TickMarkType.Time:
      return `${two(d.getHours())}:${two(d.getMinutes())}`;
    case TickMarkType.TimeWithSeconds:
      return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  }
}

interface LegendRow {
  el: HTMLDivElement;
  values: HTMLSpanElement;
}

class LwcEngine implements LightweightEngine {
  readonly id = "lightweight-charts";
  readonly counters: Record<string, number> = { snapshot: 0, fullData: 0, priceData: 0, updates: 0, rewindow: 0 };
  private readonly host: HTMLElement;
  private readonly root: HTMLDivElement;
  private readonly legendLayer: HTMLDivElement;
  private readonly chart: IChartApi;
  private style: ChartStyle;
  private pal: Palette;
  private price: ISeriesApi<SeriesType> | null = null;
  private hma: ISeriesApi<"Line"> | null = null;
  private readonly vol: ISeriesApi<"Histogram">;
  private readonly rsi: ISeriesApi<"Line">;
  private readonly macdHist: ISeriesApi<"Histogram">;
  private readonly macdLine: ISeriesApi<"Line">;
  private readonly macdSignal: ISeriesApi<"Line">;

  // Data mirror (needed to restyle without refetching and for the legend).
  private t: number[] = [];
  private o: number[] = [];
  private h: number[] = [];
  private l: number[] = [];
  private c: number[] = [];
  private v: number[] = [];
  private ind: number[][] = [];
  private col = new Map<string, number>();
  private colMemo = new Map<string, number>();
  private meta: IndicatorMeta[] = [];
  private precision = 2;
  private symbol = "";
  private timeframe = "";

  private hover: number | null = null;
  /** Mirror indices of the bars currently handed to the chart (inclusive). */
  private winA = 0;
  private winB = -1;
  private rewindowTimer: ReturnType<typeof setTimeout> | null = null;
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Set<number>();
  private windowLock = false;
  private nearStart: (() => void) | null = null;
  private nearStartArmed = false;
  private legendRaf = 0;
  private readonly legends: Record<"price" | "volume" | "rsi" | "macd", LegendRow>;
  private readonly ro: ResizeObserver;
  private priceFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  private readonly volFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  private readonly twoFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  constructor(host: HTMLElement, init: EngineInit) {
    this.host = host;
    this.style = init.style;
    this.pal = PALETTES[init.colorMode];
    this.root = document.createElement("div");
    this.root.className = "chart-canvas";
    this.legendLayer = document.createElement("div");
    this.legendLayer.setAttribute("aria-hidden", "true");
    host.append(this.root, this.legendLayer);

    this.chart = createChart(this.root, {
      autoSize: true,
      layout: {
        background: { color: CHART_CHROME.background },
        textColor: CHART_CHROME.text,
        fontFamily: CHART_CHROME.font,
        fontSize: 11,
        attributionLogo: false, // attribution + link live in the site footer (Apache-2.0 NOTICE)
        panes: { separatorColor: CHART_CHROME.border, separatorHoverColor: "rgba(255,255,255,0.08)", enableResize: true },
      },
      grid: { vertLines: { color: CHART_CHROME.grid }, horzLines: { color: CHART_CHROME.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: CHART_CHROME.crosshair, labelBackgroundColor: CHART_CHROME.crosshairLabel, width: 1 },
        horzLine: { color: CHART_CHROME.crosshair, labelBackgroundColor: CHART_CHROME.crosshairLabel, width: 1 },
      },
      rightPriceScale: { borderColor: CHART_CHROME.border },
      timeScale: {
        borderColor: CHART_CHROME.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 7,
        // Let users zoom out to the whole history; conflation merges sub-pixel bars when drawing.
        minBarSpacing: 0.005,
        enableConflation: false,
        tickMarkFormatter: tickMark,
      },
      localization: { timeFormatter: (t: Time) => FULL_TIME.format(new Date((t as number) * 1000)) },
      kineticScroll: { touch: true, mouse: false },
    });

    this.addPriceSeries();
    this.vol = this.chart.addSeries(
      HistogramSeries,
      { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false },
      PANE.volume,
    );
    this.rsi = this.chart.addSeries(
      LineSeries,
      {
        ...this.lineBase(this.pal.line),
        priceFormat: { type: "price", precision: 2, minMove: 0.01 },
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
      },
      PANE.rsi,
    );
    for (const [price, style] of [
      [70, LineStyle.Dashed],
      [50, LineStyle.Dotted],
      [30, LineStyle.Dashed],
    ] as const) {
      this.rsi.createPriceLine({ price, color: CHART_CHROME.guide, lineWidth: 1, lineStyle: style, axisLabelVisible: false, title: "" });
    }
    this.macdHist = this.chart.addSeries(
      HistogramSeries,
      { priceLineVisible: false, lastValueVisible: false },
      PANE.macd,
    );
    this.macdLine = this.chart.addSeries(LineSeries, { ...this.lineBase(this.pal.line), lastValueVisible: false }, PANE.macd);
    this.macdSignal = this.chart.addSeries(LineSeries, { ...this.lineBase(this.pal.accent), lastValueVisible: false }, PANE.macd);

    const panes = this.chart.panes();
    panes.forEach((p, i) => {
      p.setPreserveEmptyPane(true);
      p.setStretchFactor(STRETCH[i] ?? 0.1);
    });
    this.chart.priceScale("right", PANE.volume).applyOptions({ scaleMargins: { top: 0.12, bottom: 0 } });

    this.legends = {
      price: this.legendRow(),
      volume: this.legendRow(),
      rsi: this.legendRow(),
      macd: this.legendRow(),
    };
    this.chart.subscribeCrosshairMove(this.onCrosshair);
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(this.onRange);
    this.ro = new ResizeObserver(() => this.positionLegends());
    this.ro.observe(host);
    host.addEventListener("pointerup", this.onPointerUp);
  }

  // ---- public API ------------------------------------------------------------------------

  onNearStart(cb: () => void): void {
    this.nearStart = cb;
  }

  /** Bars currently on screen and bars handed to the chart (diagnostics). */
  viewInfo(): ViewInfo {
    const v = this.visibleMirror();
    const from = v ? Math.max(0, v.from) : 0;
    const to = v ? Math.min(this.t.length - 1, v.to) : -1;
    const r = this.chart.timeScale().getVisibleLogicalRange();
    return {
      visible: Math.max(0, Math.round(to - from + 1)),
      window: this.winB - this.winA + 1,
      rawFrom: r ? Math.round(r.from) : NaN,
      rawTo: r ? Math.round(r.to) : NaN,
      barSpacing: this.chart.timeScale().options().barSpacing,
    };
  }

  /** Allow another near-start request (after a failed or empty page load). */
  rearmNearStart(): void {
    this.nearStartArmed = true;
  }

  setSnapshot(s: EngineSnapshot): void {
    this.counters.snapshot = (this.counters.snapshot ?? 0) + 1;
    const prepended = s.prepended ?? 0;
    const keepRange = prepended > 0 ? this.visibleMirror() : null;
    this.symbol = s.symbol;
    this.timeframe = s.timeframe;
    this.meta = s.meta;
    this.col = new Map(s.columns.map((c, i) => [`${c.indicator}.${c.output}`, i]));
    this.colMemo.clear();
    this.t = Array.from(s.bars.t);
    this.o = Array.from(s.bars.o);
    this.h = Array.from(s.bars.h);
    this.l = Array.from(s.bars.l);
    this.c = Array.from(s.bars.c);
    this.v = Array.from(s.bars.v);
    this.ind = s.ind.map((a) => Array.from(a));
    const inferred = Math.max(inferPrecision(this.c), inferPrecision(this.o));
    this.precision = Math.min(10, s.precision ?? inferred);
    this.priceFmt = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: this.precision,
      maximumFractionDigits: this.precision,
    });
    this.applyPriceFormat();
    const n = this.t.length;
    if (keepRange) {
      // Older bars were added in front: keep the same bars on screen.
      const vis = { from: keepRange.from + prepended, to: keepRange.to + prepended };
      const [a, b] = this.plan(vis);
      this.setWindow(a, b, vis);
    } else {
      const vis = n > 0 ? { from: Math.max(0, n - INITIAL_VISIBLE_BARS), to: n + 6 } : null;
      this.setWindow(Math.max(0, n - INITIAL_WINDOW), n - 1, vis);
    }
    this.buildLegendLabels();
    this.nearStartArmed = true;
    this.hover = null;
    this.scheduleLegend();
    requestAnimationFrame(() => this.positionLegends());
  }

  applyUpdates(updates: readonly BarUpdate[]): boolean {
    this.counters.updates = (this.counters.updates ?? 0) + updates.length;
    const batch = this.winB - this.winA + 1 > BATCH_ABOVE;
    for (const u of updates) {
      const following = this.winB === this.t.length - 1;
      const i = this.upsert(u);
      if (i < 0) continue;
      if (following && i === this.winB + 1) this.winB = i; // a new bar at the live edge
      if (i < this.winA || i > this.winB) continue; // outside the drawn window: mirror only
      if (batch) this.pending.add(i);
      else this.pushPoint(i);
    }
    if (batch && this.pending.size && !this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null;
        const idx = [...this.pending].sort((x, y) => x - y);
        this.pending.clear();
        for (const i of idx) if (i >= this.winA && i <= this.winB) this.pushPoint(i);
      }, BATCH_MS);
    }
    if (this.hover === null) this.scheduleLegend();
    return !batch;
  }

  private pushPoint(i: number): void {
    const historical = i < this.winB;
    const time = ts(this.t[i] as number);
    this.price?.update(this.pricePoint(i, time), historical);
    this.vol.update(this.volPoint(i, time), historical);
    if (this.hma) this.hma.update(this.linePoint(i, time, "hma"), historical);
    this.rsi.update(this.linePoint(i, time, "rsi"), historical);
    this.macdLine.update(this.linePoint(i, time, "macd", "macd"), historical);
    this.macdSignal.update(this.linePoint(i, time, "macd", "signal"), historical);
    this.macdHist.update(this.histPoint(i, time), historical);
  }

  /** Visible range in mirror indices (null before data). */
  private visibleMirror(): { from: number; to: number } | null {
    const r = this.chart.timeScale().getVisibleLogicalRange();
    return r ? { from: r.from + this.winA, to: r.to + this.winA } : null;
  }

  private margin(span: number): number {
    return Math.min(MAX_WINDOW_MARGIN, Math.max(MIN_WINDOW_MARGIN, span * 2));
  }

  /** Window that covers the visible range plus a margin on each side. */
  private plan(vis: { from: number; to: number }): [number, number] {
    const n = this.t.length;
    // Zoomed far out: hand over everything once instead of growing the window step by step.
    if (vis.to - vis.from > 5_000) return [0, n - 1];
    const m = this.margin(Math.max(1, vis.to - vis.from));
    const a = Math.max(0, Math.floor(vis.from - m));
    let b = Math.min(n - 1, Math.ceil(vis.to + m));
    if (b >= n - 1 - m / 2) b = n - 1; // close to the live edge: follow it
    return [a, b];
  }

  /** Hand bars [a, b] to the chart and keep `vis` (mirror indices) on screen. */
  private setWindow(a: number, b: number, vis: { from: number; to: number } | null): void {
    this.counters.rewindow = (this.counters.rewindow ?? 0) + 1;
    this.winA = a;
    this.winB = b;
    this.pending.clear();
    const scale = this.chart.timeScale();
    // Conflation (merging sub-pixel bars) keeps very wide windows at 60 fps, but in 5.2.1 it
    // also makes setVisibleLogicalRange a no-op. So: switch it off, load the window, place
    // the view, then switch it on again only for wide windows.
    scale.applyOptions({ enableConflation: false });
    this.setAllData();
    if (vis) scale.setVisibleLogicalRange({ from: vis.from - a, to: vis.to - a });
    if (b - a + 1 > BATCH_ABOVE) {
      this.windowLock = true;
      requestAnimationFrame(() => {
        scale.applyOptions({ enableConflation: true });
        this.windowLock = false;
      });
    }
  }

  /** After panning/zooming: move the window when the view nears its edges, or shrink it. */
  private checkWindow(): void {
    this.rewindowTimer = null;
    if (this.windowLock) {
      this.rewindowTimer = setTimeout(() => this.checkWindow(), 60);
      return;
    }
    const vis = this.visibleMirror();
    const n = this.t.length;
    if (!vis || n === 0) return;
    const span = Math.max(1, vis.to - vis.from);
    const keep = this.margin(span) / 2;
    const leftOk = this.winA === 0 || vis.from - keep >= this.winA;
    const rightOk = this.winB === n - 1 || vis.to + keep <= this.winB;
    const tooBig = this.winB - this.winA + 1 > Math.max(INITIAL_WINDOW, span + 4 * this.margin(span));
    if (leftOk && rightOk && !tooBig) return;
    const [a, b] = this.plan(vis);
    if (a !== this.winA || b !== this.winB) this.setWindow(a, b, vis);
  }

  setStyle(style: ChartStyle): void {
    if (style === this.style) return;
    const range = this.chart.timeScale().getVisibleLogicalRange();
    this.style = style;
    if (this.price) this.chart.removeSeries(this.price);
    if (this.hma) this.chart.removeSeries(this.hma);
    this.price = null;
    this.hma = null;
    this.addPriceSeries();
    this.applyPriceFormat();
    this.setPriceData();
    if (range) this.chart.timeScale().setVisibleLogicalRange(range);
  }

  setColorMode(mode: ColorMode): void {
    if (this.pal === PALETTES[mode]) return;
    this.pal = PALETTES[mode];
    this.price?.applyOptions(this.priceOptions());
    this.hma?.applyOptions({ color: this.pal.accent });
    this.macdSignal.applyOptions({ color: this.pal.accent });
    this.setAllData();
  }

  barCount(): number {
    return this.t.length;
  }

  lastBar(): Bar | null {
    const i = this.t.length - 1;
    if (i < 0) return null;
    return { t: this.t[i] as number, o: this.o[i] as number, h: this.h[i] as number, l: this.l[i] as number, c: this.c[i] as number, v: this.v[i] as number, closed: false };
  }

  screenshot(): HTMLCanvasElement {
    return this.chart.takeScreenshot(true, false);
  }

  keyboard(action: KeyAction): void {
    const scale = this.chart.timeScale();
    const opts = scale.options();
    switch (action) {
      case "left":
        scale.scrollToPosition(scale.scrollPosition() - 10, false);
        break;
      case "right":
        scale.scrollToPosition(scale.scrollPosition() + 10, false);
        break;
      case "zoomIn":
        scale.applyOptions({ barSpacing: Math.min(60, opts.barSpacing * 1.25) });
        break;
      case "zoomOut":
        scale.applyOptions({ barSpacing: Math.max(0.5, opts.barSpacing / 1.25) });
        break;
      case "reset": {
        const n = this.t.length;
        scale.applyOptions({ barSpacing: 7 });
        // Back to the live edge with the default window and view.
        this.setWindow(Math.max(0, n - INITIAL_WINDOW), n - 1, { from: Math.max(0, n - INITIAL_VISIBLE_BARS), to: n + 6 });
        break;
      }
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.legendRaf);
    if (this.rewindowTimer) clearTimeout(this.rewindowTimer);
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.ro.disconnect();
    this.host.removeEventListener("pointerup", this.onPointerUp);
    this.chart.unsubscribeCrosshairMove(this.onCrosshair);
    this.chart.timeScale().unsubscribeVisibleLogicalRangeChange(this.onRange);
    this.chart.remove();
    this.root.remove();
    this.legendLayer.remove();
  }

  // ---- series construction -------------------------------------------------------------

  private lineBase(color: string): LineSeriesPartialOptions {
    return { color, lineWidth: 1, priceLineVisible: false, crosshairMarkerVisible: false, lastValueVisible: true };
  }

  private priceOptions(): CandlestickSeriesPartialOptions & LineSeriesPartialOptions & AreaSeriesPartialOptions {
    const p = this.pal;
    if (this.style === "line") return { color: p.line, lineWidth: 2 };
    if (this.style === "area") return { lineColor: p.line, topColor: p.areaTop, bottomColor: "rgba(0,0,0,0)", lineWidth: 2 };
    const hollow = this.style === "hollow";
    return {
      upColor: hollow ? "rgba(0,0,0,0)" : p.up,
      downColor: p.down,
      borderUpColor: p.upBorder,
      borderDownColor: p.downBorder,
      wickUpColor: p.upWick,
      wickDownColor: p.downWick,
      borderVisible: true,
    };
  }

  private addPriceSeries(): void {
    const common = { priceLineVisible: true, priceLineColor: "rgba(169, 200, 245, 0.55)", lastValueVisible: true };
    const opts = { ...common, ...this.priceOptions() };
    if (this.style === "line") this.price = this.chart.addSeries(LineSeries, opts, PANE.price);
    else if (this.style === "area") this.price = this.chart.addSeries(AreaSeries, opts, PANE.price);
    else this.price = this.chart.addSeries(CandlestickSeries, opts, PANE.price);
    this.chart.priceScale("right", PANE.price).applyOptions({ scaleMargins: { top: 0.08, bottom: 0.06 } });
    this.hma = this.chart.addSeries(LineSeries, { ...this.lineBase(this.pal.accent), lineWidth: 2 }, PANE.price);
  }

  private applyPriceFormat(): void {
    const priceFormat = { type: "price" as const, precision: this.precision, minMove: 10 ** -this.precision };
    this.price?.applyOptions({ priceFormat });
    this.hma?.applyOptions({ priceFormat });
    this.macdLine.applyOptions({ priceFormat });
    this.macdSignal.applyOptions({ priceFormat });
    this.macdHist.applyOptions({ priceFormat });
  }

  // ---- data ------------------------------------------------------------------------------

  private upsert(u: BarUpdate): number {
    const n = this.t.length;
    const last = n ? (this.t[n - 1] as number) : Number.NEGATIVE_INFINITY;
    let i: number;
    if (u.bar.t > last) {
      i = n;
      this.t.push(u.bar.t);
      this.o.push(0);
      this.h.push(0);
      this.l.push(0);
      this.c.push(0);
      this.v.push(0);
      for (const col of this.ind) col.push(Number.NaN);
      while (this.ind.length < u.ind.length) this.ind.push(Array<number>(n + 1).fill(Number.NaN));
    } else {
      i = lowerBound(this.t, u.bar.t);
      if (this.t[i] !== u.bar.t) return -1; // never insert in the middle
    }
    this.o[i] = u.bar.o;
    this.h[i] = u.bar.h;
    this.l[i] = u.bar.l;
    this.c[i] = u.bar.c;
    this.v[i] = u.bar.v;
    u.ind.forEach((x, k) => {
      const col = this.ind[k];
      if (col) col[i] = x;
    });
    return i;
  }

  /** Column index for "<prefix>:<params>.<output>" (or "ha.<output>"), resolved once per snapshot. */
  private colIndex(prefix: string, output: string): number {
    const memo = `${prefix}|${output}`;
    const hit = this.colMemo.get(memo);
    if (hit !== undefined) return hit;
    let found = -1;
    for (const [key, k] of this.col) {
      const id = key.slice(0, key.lastIndexOf("."));
      const out = key.slice(key.lastIndexOf(".") + 1);
      if (out === output && (id === prefix || id.startsWith(`${prefix}:`))) {
        found = k;
        break;
      }
    }
    this.colMemo.set(memo, found);
    return found;
  }

  private value(i: number, prefix: string, output = "value"): number {
    const k = this.colIndex(prefix, output);
    return k < 0 ? Number.NaN : (this.ind[k]?.[i] ?? Number.NaN);
  }

  private pricePoint(i: number, time: UTCTimestamp) {
    if (this.style === "line" || this.style === "area") return { time, value: this.c[i] as number };
    if (this.style === "heikin-ashi") {
      return { time, open: this.value(i, "ha", "o"), high: this.value(i, "ha", "h"), low: this.value(i, "ha", "l"), close: this.value(i, "ha", "c") };
    }
    return { time, open: this.o[i] as number, high: this.h[i] as number, low: this.l[i] as number, close: this.c[i] as number };
  }

  private volPoint(i: number, time: UTCTimestamp) {
    const up = (this.c[i] as number) >= (this.o[i] as number);
    return { time, value: this.v[i] as number, color: up ? this.pal.volUp : this.pal.volDown };
  }

  private linePoint(i: number, time: UTCTimestamp, prefix: string, output = "value") {
    const x = this.value(i, prefix, output);
    return Number.isFinite(x) ? { time, value: x } : { time };
  }

  /** Histogram shaded by sign and slope: strong when expanding, faint when contracting. */
  private histPoint(i: number, time: UTCTimestamp) {
    const x = this.value(i, "macd", "hist");
    if (!Number.isFinite(x)) return { time };
    const prev = i > 0 ? this.value(i - 1, "macd", "hist") : Number.NaN;
    const expanding = !Number.isFinite(prev) || Math.abs(x) >= Math.abs(prev);
    const base = x >= 0 ? this.pal.histUp : this.pal.histDown;
    return { time, value: x, color: expanding ? base : base.replace(/[\d.]+\)$/, "0.25)") };
  }

  private setPriceData(): void {
    this.counters.priceData = (this.counters.priceData ?? 0) + 1;
    const a = this.winA;
    const m = Math.max(0, this.winB - a + 1);
    const price = new Array(m);
    const hma = new Array(m);
    for (let k = 0; k < m; k++) {
      const i = a + k;
      const time = ts(this.t[i] as number);
      price[k] = this.pricePoint(i, time);
      hma[k] = this.linePoint(i, time, "hma");
    }
    this.price?.setData(price);
    this.hma?.setData(hma);
  }

  private setAllData(): void {
    this.counters.fullData = (this.counters.fullData ?? 0) + 1;
    this.setPriceData();
    const a = this.winA;
    const m = Math.max(0, this.winB - a + 1);
    const vol = new Array(m);
    const rsi = new Array(m);
    const ml = new Array(m);
    const ms = new Array(m);
    const mh = new Array(m);
    for (let k = 0; k < m; k++) {
      const i = a + k;
      const time = ts(this.t[i] as number);
      vol[k] = this.volPoint(i, time);
      rsi[k] = this.linePoint(i, time, "rsi");
      ml[k] = this.linePoint(i, time, "macd", "macd");
      ms[k] = this.linePoint(i, time, "macd", "signal");
      mh[k] = this.histPoint(i, time);
    }
    this.vol.setData(vol);
    this.rsi.setData(rsi);
    this.macdLine.setData(ml);
    this.macdSignal.setData(ms);
    this.macdHist.setData(mh);
  }

  // ---- legend ----------------------------------------------------------------------------

  private legendRow(): LegendRow {
    const el = document.createElement("div");
    el.className = "legend";
    const values = document.createElement("span");
    values.className = "vals";
    el.append(values);
    this.legendLayer.append(el);
    return { el, values };
  }

  private buildLegendLabels(): void {
    const label = (row: LegendRow, parts: (string | Node)[]): void => {
      row.el.replaceChildren(...parts, row.values);
    };
    const chip = (m: IndicatorMeta | undefined): Node[] => {
      if (!m?.lag) return [];
      const s = document.createElement("span");
      s.className = "lag";
      s.textContent = m.lag.label;
      s.title = `${m.lag.detail} Closed-bar values never repaint; only the forming bar updates.`;
      return [s];
    };
    const swatch = (color: string, text: string): Node => {
      const w = document.createElement("span");
      const sw = document.createElement("span");
      sw.className = "swatch";
      sw.style.background = color;
      w.append(sw, text);
      return w;
    };
    const find = (p: string) => this.meta.find((m) => m.id.startsWith(`${p}:`));
    const hma = find("hma");
    const rsi = find("rsi");
    const macd = find("macd");
    label(this.legends.price, [`${this.symbol} · ${this.timeframe}`, ...(hma ? [swatch(this.pal.accent, hma.label), ...chip(hma)] : [])]);
    label(this.legends.volume, ["Volume"]);
    label(this.legends.rsi, rsi ? [swatch(this.pal.line, rsi.label), ...chip(rsi)] : []);
    label(this.legends.macd, macd ? [swatch(this.pal.accent, macd.label), ...chip(macd)] : []);
  }

  private onCrosshair = (p: MouseEventParams<Time>): void => {
    if (p.time === undefined || p.point === undefined) {
      this.hover = null;
    } else {
      const i = lowerBound(this.t, (p.time as number) * 1000);
      this.hover = i < this.t.length ? i : null;
    }
    this.scheduleLegend();
  };

  /** Ask for older history once per snapshot when fewer than 40 bars remain to the left. */
  private onRange = (r: LogicalRange | null): void => {
    if (!r || this.t.length === 0) return;
    if (!this.rewindowTimer) this.rewindowTimer = setTimeout(() => this.checkWindow(), 60);
    if (!this.nearStartArmed) return;
    // Page in older history only while browsing (zoomed in). Zoomed all the way out, every
    // page would land at the left edge again and keep loading.
    if (r.from + this.winA < 40 && r.to - r.from < 5_000) {
      this.nearStartArmed = false;
      this.nearStart?.();
    }
  };

  private onPointerUp = (): void => {
    requestAnimationFrame(() => this.positionLegends());
  };

  private scheduleLegend(): void {
    if (this.legendRaf) return;
    this.legendRaf = requestAnimationFrame(() => {
      this.legendRaf = 0;
      this.renderLegend();
    });
  }

  private renderLegend(): void {
    const i = this.hover ?? this.t.length - 1;
    if (i < 0) return;
    const f = (x: number, fmt: Intl.NumberFormat) => (Number.isFinite(x) ? fmt.format(x) : "—");
    const p = this.priceFmt;
    const o = this.o[i] as number;
    const c = this.c[i] as number;
    const chg = o ? ((c - o) / o) * 100 : 0;
    this.legends.price.values.textContent =
      `O ${f(o, p)}  H ${f(this.h[i] as number, p)}  L ${f(this.l[i] as number, p)}  C ${f(c, p)}  ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%` +
      (this.hma ? `   HMA ${f(this.value(i, "hma"), p)}` : "");
    this.legends.volume.values.textContent = f(this.v[i] as number, this.volFmt);
    this.legends.rsi.values.textContent = f(this.value(i, "rsi"), this.twoFmt);
    this.legends.macd.values.textContent = `${f(this.value(i, "macd", "macd"), p)}  ${f(this.value(i, "macd", "signal"), p)}  ${f(this.value(i, "macd", "hist"), p)}`;
  }

  private positionLegends(): void {
    const base = this.root.getBoundingClientRect();
    const rows = [this.legends.price, this.legends.volume, this.legends.rsi, this.legends.macd];
    this.chart.panes().forEach((pane, k) => {
      const el = pane.getHTMLElement();
      const row = rows[k];
      if (!el || !row) return;
      row.el.style.top = `${el.getBoundingClientRect().top - base.top + 6}px`;
    });
  }
}

function lowerBound(a: readonly number[], x: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((a[mid] as number) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
