import { chartTimeZone, TIME_CHANGE } from "../display-time";
import type { Bar, ColorRole, IndicatorMeta, OutputStyle } from "@insightaxis/indicators";
import {
  AreaSeries,
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type AreaSeriesPartialOptions,
  type CandlestickSeriesPartialOptions,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineSeriesPartialOptions,
  type Logical,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { applyEwEvents, type DegreeId, type EwEvent, type EwState } from "@insightaxis/ew-engine";
import { PatternBook, type Layer, type PatternEvent } from "@insightaxis/patterns";
import { DrawingController } from "../drawings/controller";
import { logicalToTime, timeToLogical, type DrawingKind, type Mapper } from "../drawings/model";
import { DrawingsPrimitive } from "../drawings/primitive";
import { DrawingStore, loadDrawings, saveDrawings } from "../drawings/store";
import { TF_MS, type BarUpdate, type Timeframe } from "../market/types";
import { CANDLE_LABEL } from "./patterns-layers";
import { PatternsPrimitive } from "./patterns-primitive";
import { CHART_CHROME, DRAWING_PALETTES, PALETTES, type Palette } from "./theme";
import type { ChartEngine, ChartStyle, ColorMode, EngineInit, EngineSnapshot, ScaleMode } from "./types";
import { VerdictOverlayPrimitive, type VerdictOverlay } from "./verdict-overlay";
import { DESIGN_TOKENS } from "../design-tokens";

const PANE_PRICE = 0;
/** Our scale names to Lightweight Charts price scale modes. Percent is relative to the first visible bar. */
const SCALE: Record<ScaleMode, PriceScaleMode> = { normal: PriceScaleMode.Normal, log: PriceScaleMode.Logarithmic, percent: PriceScaleMode.Percentage };
const PANE_VOLUME = 1;
const FIRST_OWN_PANE = 2;
const INITIAL_VISIBLE_BARS = 180;
/**
 * Lightweight Charts rebuilds a series' full point list on every data change (O(N) per
 * series per tick), so the chart only receives a window of bars around the view. The full
 * history stays in this adapter's mirror arrays and the window follows panning and zooming.
 */
const MIN_WINDOW_MARGIN = 600;
const MAX_WINDOW_MARGIN = 20_000;
const INITIAL_WINDOW = 3_000;
const MAX_RENDERED_POINTS = 3_500;
const MIN_BAR_SPACING = 0.005;
const MAX_MARKERS = 400;
/** Outputs that feed other outputs or markers and are not worth a legend entry. */
const LEGEND_SKIP = new Set(["slope", "pivotBack", "signal"]);

/** Diagnostics: bars on screen, bars handed to the chart, raw logical range, bar spacing. */
export interface ViewInfo {
  visible: number;
  window: number;
  rendered: number;
  stride: number;
  rawFrom: number;
  rawTo: number;
  barSpacing: number;
}

type KeyAction = "left" | "right" | "up" | "down" | "zoomIn" | "zoomOut" | "reset";
export interface ChartTimeRange {
  from: number;
  to: number;
}
export interface ChartSyncListener {
  crosshair(time: number | null): void;
  range(range: ChartTimeRange): void;
}

export interface LightweightEngine extends ChartEngine {
  setSyncListener(listener: ChartSyncListener | null): void;
  visibleTimeRange(): ChartTimeRange | null;
  syncCrosshair(time: number | null): void;
  syncRange(range: ChartTimeRange): void;
  setComparison(symbol: string, values: ReadonlyMap<number, number>): boolean;
  updateComparison(time: number, close: number): void;
  clearComparison(): void;
  keyboard(action: KeyAction): void;
  rearmNearStart(): void;
  viewInfo(): ViewInfo;
  /** Call counters for diagnostics (full data loads vs incremental updates). */
  counters: Record<string, number>;
  /** Drawings of the current instrument. */
  readonly drawStore: DrawingStore;
  readonly drawController: DrawingController;
  /** Called when the text tool needs a label; resolve to null to cancel. */
  setTextPrompt(fn: ((at: { x: number; y: number }) => Promise<string | null>) | null): void;
  /** Called when the active drawing tool changes (including when a drawing is finished). */
  setToolListener(fn: ((tool: DrawingKind | null) => void) | null): void;
  formatPrice(p: number): string;
  /** (time, price) <-> pixel inside the plot, for tests and tools. Null when off the scales. */
  project(t: number, p: number): { x: number; y: number } | null;
  unproject(x: number, y: number): { t: number; p: number } | null;
  lastPrice(): number | null;
  timeframeMs(): number;
  /** An indicator output on the bar `fromEnd` bars before the newest (0 = newest), for checks against other sources. */
  indicatorAt(id: string, output: string, fromEnd: number): { t: number; v: number } | null;
  /** Structure and pattern events (from the worker). `reset` replaces everything already held. */
  setPatterns(events: readonly PatternEvent[], reset: boolean): void;
  setPatternLayers(layers: ReadonlySet<Layer>): void;
  /** Elliott Wave state: `state` replaces everything, otherwise `events` are applied. */
  setEw(state: EwState | null, events: readonly EwEvent[]): void;
  setEwDegrees(degrees: ReadonlySet<DegreeId>): void;
  readonly ewState: EwState;
  /** Called (at most once per frame) when the held events change. */
  setPatternListener(fn: (() => void) | null): void;
  readonly patternBook: PatternBook;
  /** The verdict overlay (null removes it). */
  setOverlay(ov: VerdictOverlay | null): void;
  /** Items currently drawn by the verdict overlay, for tests. */
  overlayItems(): number;
  /** Lightweight Charts price scale mode of the price pane (0 normal, 1 log, 2 percent), for tests. */
  priceScaleMode(): number;
}

export function createLightweightEngine(host: HTMLElement, init: EngineInit): LightweightEngine {
  return new LwcEngine(host, init);
}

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
function timeFormatters() {
  const timeZone = chartTimeZone();
  const utc = timeZone === "UTC";
  const month = new Intl.DateTimeFormat(undefined, { month: "short", timeZone });
  const full = new Intl.DateTimeFormat(undefined, {
    year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    timeZone, timeZoneName: "short",
  });
  function tickMark(time: Time, type: TickMarkType): string {
    const d = new Date(Number(time) * 1000);
    const hh = two(utc ? d.getUTCHours() : d.getHours());
    const mm = two(utc ? d.getUTCMinutes() : d.getMinutes());
    switch (type) {
      case TickMarkType.Year: return String(utc ? d.getUTCFullYear() : d.getFullYear());
      case TickMarkType.Month: return month.format(d);
      case TickMarkType.DayOfMonth: return String(utc ? d.getUTCDate() : d.getDate());
      case TickMarkType.Time: return `${hh}:${mm}`;
      case TickMarkType.TimeWithSeconds: return `${hh}:${mm}:${two(utc ? d.getUTCSeconds() : d.getSeconds())}`;
    }
  }
  return { tickMark, full };
}

/** One drawn output of an indicator: its chart series and the mirror column it reads. */
interface OutSeries {
  name: string;
  kind: "line" | "histogram";
  series: ISeriesApi<"Line"> | ISeriesApi<"Histogram">;
  col: number;
}

interface LegendPart {
  /** Shown before the value when an indicator has several values. */
  name: string | null;
  read(i: number): string;
}

interface IndRuntime {
  meta: IndicatorMeta;
  /** Pane index (0 for overlays). */
  pane: number;
  outs: OutSeries[];
  parts: LegendPart[];
  values: HTMLSpanElement | null;
  markerCol: number;
}

class LwcEngine implements LightweightEngine {
  readonly id = "lightweight-charts";
  readonly counters: Record<string, number> = { snapshot: 0, fullData: 0, priceData: 0, updates: 0, rewindow: 0 };
  readonly drawStore = new DrawingStore();
  readonly drawController: DrawingController;
  readonly patternBook = new PatternBook();
  private readonly patternPrim: PatternsPrimitive;
  private readonly overlayPrim: VerdictOverlayPrimitive;
  private overlay: VerdictOverlay | null = null;
  private scaleMode: ScaleMode = "normal";
  private patternLayers: ReadonlySet<Layer> = new Set();
  private patternListener: (() => void) | null = null;
  ewState: EwState = { snapshots: {}, invalidated: {} };
  private ewShown: ReadonlySet<DegreeId> = new Set();
  private patternRaf = 0;
  private readonly host: HTMLElement;
  private readonly root: HTMLDivElement;
  private readonly legendLayer: HTMLDivElement;
  private readonly chart: IChartApi;
  private style: ChartStyle;
  private mode: ColorMode;
  private pal: Palette;
  private price: ISeriesApi<SeriesType> | null = null;
  private comparison: { series: ISeriesApi<"Line">; values: Map<number, number>; factor: number | null } | null = null;
  private markers: ISeriesMarkersPluginApi<Time> | null = null;
  private readonly vol: ISeriesApi<"Histogram">;
  private readonly drawPrim: DrawingsPrimitive;
  private textPrompt: ((at: { x: number; y: number }) => Promise<string | null>) | null = null;
  private toolListener: ((tool: DrawingKind | null) => void) | null = null;
  private drawKey: string | null = null;
  private drawLoading = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  // Data mirror (needed to restyle without refetching and for the legend).
  private t: number[] = [];
  private o: number[] = [];
  private h: number[] = [];
  private l: number[] = [];
  private c: number[] = [];
  private v: number[] = [];
  private ind: number[][] = [];
  private col = new Map<string, number>();
  private ha = { o: -1, h: -1, l: -1, c: -1 };
  private inds: IndRuntime[] = [];
  private indSig = "";
  private priceLegend: HTMLSpanElement | null = null;
  private volLegend: HTMLSpanElement | null = null;
  private stacks: HTMLDivElement[] = [];
  private precision = 2;
  private symbol = "";
  private timeframe = "";
  private tfMs = TF_MS["1m"];

  private hover: number | null = null;
  private syncListener: ChartSyncListener | null = null;
  /** Mirror indices of the bars currently handed to the chart (inclusive). */
  private winA = 0;
  private winB = -1;
  private stride = 1;
  private rewindowTimer: ReturnType<typeof setTimeout> | null = null;
  private nearStart: (() => void) | null = null;
  private nearStartArmed = false;
  private legendRaf = 0;
  private readonly ro: ResizeObserver;
  private clockLabels = timeFormatters();
  private readonly updateTimeZone = () => {
    this.clockLabels = timeFormatters();
    this.chart.applyOptions({ timeScale: { tickMarkFormatter: this.clockLabels.tickMark },
      localization: { timeFormatter: (t: Time) => this.clockLabels.full.format(new Date(Number(t) * 1000)) } });
  };
  private priceFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  private readonly volFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  private readonly twoFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  constructor(host: HTMLElement, init: EngineInit) {
    this.host = host;
    this.style = init.style;
    this.mode = init.colorMode;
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
      rightPriceScale: {
        borderColor: CHART_CHROME.border,
        autoScale: true,
      },
      timeScale: {
        borderColor: CHART_CHROME.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 7,
        // The adapter aggregates wide windows before handing data to the renderer.
        minBarSpacing: MIN_BAR_SPACING,
        enableConflation: false,
        tickMarkFormatter: this.clockLabels.tickMark,
      },
      localization: { timeFormatter: (t: Time) => this.clockLabels.full.format(new Date((t as number) * 1000)) },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: true,
        axisDoubleClickReset: true,
        mouseWheel: true,
        pinch: true,
      },
      kineticScroll: { touch: true, mouse: true },
    });

    // Drawings: one primitive on the price series, one controller on the host.
    this.drawPrim = new DrawingsPrimitive({
      store: this.drawStore,
      mapper: () => this.mapper(),
      draft: () => {
        const c = this.drawController;
        return c.draft ? { kind: c.draft.kind, pts: c.draft.pts, cursor: c.cursor } : null;
      },
      hover: () => this.drawController.hover,
      last: () => this.lastPrice(),
      colors: () => DRAWING_PALETTES[this.mode],
      formatPrice: (p) => this.formatPrice(p),
      formatTime: (t) => this.clockLabels.full.format(new Date(t)),
    });
    this.drawController = new DrawingController(this.drawStore, {
      el: host,
      origin: () => this.root,
      mapper: () => this.mapper(),
      askText: (at) => (this.textPrompt ? this.textPrompt(at) : Promise.resolve(null)),
      redraw: () => this.drawPrim.redraw(),
      onToolChange: (t) => this.toolListener?.(t),
    });
    this.drawStore.subscribe(() => this.scheduleSave());
    this.patternPrim = new PatternsPrimitive({
      book: this.patternBook,
      layers: () => this.patternLayers,
      ew: () => this.ewState,
      ewDegrees: () => this.ewShown,
      mapper: () => this.mapper(),
      colors: () => DRAWING_PALETTES[this.mode],
      formatPrice: (p) => this.formatPrice(p),
    });

    this.overlayPrim = new VerdictOverlayPrimitive({ overlay: () => this.overlay, mapper: () => this.mapper(), colors: () => DRAWING_PALETTES[this.mode] });
    this.scaleMode = init.scaleMode ?? "normal";
    this.addPriceSeries();
    this.vol = this.chart.addSeries(
      HistogramSeries,
      { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false },
      PANE_VOLUME,
    );
    this.chart.priceScale("right", PANE_VOLUME).applyOptions({ scaleMargins: { top: 0.12, bottom: 0 } });
    this.chart.panes().forEach((p) => p.setPreserveEmptyPane(true));
    this.applyStretch(0);

    this.chart.subscribeCrosshairMove(this.onCrosshair);
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(this.onRange);
    this.ro = new ResizeObserver(() => this.positionLegends());
    this.ro.observe(host);
    window.addEventListener(TIME_CHANGE, this.updateTimeZone);
    host.addEventListener("pointerup", this.onPointerUp);
  }

  // ---- public API ------------------------------------------------------------------------

  onNearStart(cb: () => void): void {
    this.nearStart = cb;
  }

  setTextPrompt(fn: ((at: { x: number; y: number }) => Promise<string | null>) | null): void {
    this.textPrompt = fn;
  }

  setPatterns(events: readonly PatternEvent[], reset: boolean): void {
    if (reset) this.patternBook.clear();
    this.patternBook.add(events);
    if (this.patternLayers.has("candle") && (reset || events.some((e) => e.layer === "candle"))) this.rebuildMarkers();
    this.notifyPatterns();
  }

  setPatternLayers(layers: ReadonlySet<Layer>): void {
    this.patternLayers = layers;
    this.rebuildMarkers();
    this.patternPrim.redraw();
    this.notifyPatterns();
  }

  setEw(state: EwState | null, events: readonly EwEvent[]): void {
    this.ewState = state ?? applyEwEvents(this.ewState, events);
    this.notifyPatterns();
  }

  setEwDegrees(degrees: ReadonlySet<DegreeId>): void {
    this.ewShown = degrees;
    this.notifyPatterns();
  }

  setPatternListener(fn: (() => void) | null): void {
    this.patternListener = fn;
  }

  private notifyPatterns(): void {
    this.patternPrim.redraw();
    if (this.patternRaf) return;
    this.patternRaf = requestAnimationFrame(() => {
      this.patternRaf = 0;
      this.patternListener?.();
    });
  }

  setToolListener(fn: ((tool: DrawingKind | null) => void) | null): void {
    this.toolListener = fn;
  }

  formatPrice(p: number): string {
    return this.priceFmt.format(p);
  }

  project(t: number, p: number): { x: number; y: number } | null {
    const m = this.mapper();
    const x = m?.x(t) ?? null;
    const y = m?.y(p) ?? null;
    return x === null || y === null ? null : { x, y };
  }

  unproject(x: number, y: number): { t: number; p: number } | null {
    const m = this.mapper();
    const t = m?.t(x) ?? null;
    const p = m?.p(y) ?? null;
    return t === null || p === null ? null : { t, p };
  }

  indicatorAt(id: string, output: string, fromEnd: number): { t: number; v: number } | null {
    const i = this.t.length - 1 - fromEnd;
    const col = this.col.get(`${id}.${output}`);
    if (i < 0 || col === undefined) return null;
    return { t: this.t[i] as number, v: this.at(i, col) };
  }

  lastPrice(): number | null {
    const n = this.c.length;
    return n ? (this.c[n - 1] as number) : null;
  }

  timeframeMs(): number {
    return this.tfMs;
  }

  setSyncListener(listener: ChartSyncListener | null): void {
    this.syncListener = listener;
  }

  visibleTimeRange(): ChartTimeRange | null {
    const range = this.visibleMirror();
    return range && this.t.length ? {
      from: logicalToTime(this.t, this.tfMs, range.from),
      to: logicalToTime(this.t, this.tfMs, range.to),
    } : null;
  }

  syncCrosshair(time: number | null): void {
    const i = time === null ? -1 : lowerBound(this.t, time + 1) - 1;
    if (i < this.winA || i > this.winB || time === null || !this.price || time - (this.t[i] as number) >= this.tfMs) {
      this.chart.clearCrosshairPosition();
      this.hover = null;
    } else {
      const start = this.bucketStart(i);
      this.chart.setCrosshairPosition(this.c[this.bucketEnd(start)] as number, ts(this.t[start] as number), this.price);
      this.hover = start;
    }
    this.scheduleLegend();
  }

  syncRange(range: ChartTimeRange): void {
    if (this.t.length < 2 || range.to < (this.t[0] as number) || range.from > (this.t.at(-1) as number)) return;
    const from = timeToLogical(this.t, this.tfMs, range.from);
    const to = Math.max(from + 2, timeToLogical(this.t, this.tfMs, range.to));
    const vis = { from, to };
    if (from < this.winA || to > this.winB + 6 * this.stride) {
      const [a, b] = this.plan(vis);
      this.setWindow(a, b, vis);
    } else {
      this.chart.timeScale().setVisibleLogicalRange({ from: this.plotIndex(from), to: this.plotIndex(to) });
    }
  }

  setComparison(symbol: string, values: ReadonlyMap<number, number>): boolean {
    this.clearComparison();
    this.comparison = {
      series: this.chart.addSeries(LineSeries, {
        title: symbol, color: DESIGN_TOKENS.colors.brand.accentText, lineWidth: 2, priceLineVisible: false, lastValueVisible: false,
      }, PANE_PRICE),
      values: new Map(values),
      factor: null,
    };
    this.drawComparison();
    return this.comparison.factor !== null;
  }

  updateComparison(time: number, close: number): void {
    const comparison = this.comparison;
    if (!comparison) return;
    comparison.values.set(time, close);
    const i = lowerBound(this.t, time);
    if (i < this.winA || i > this.winB || this.t[i] !== time) return;
    const start = this.bucketStart(i);
    if (comparison.factor === null) this.drawComparison();
    else this.updateComparisonBucket(start);
  }

  clearComparison(): void {
    if (!this.comparison) return;
    this.chart.removeSeries(this.comparison.series);
    this.comparison = null;
    delete this.counters.comparisonSnapshotPoints;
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
      rendered: this.renderedCount(),
      stride: this.stride,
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
    const keepRange = prepended > 0 || s.keepView ? this.visibleMirror() : null;
    this.symbol = s.symbol;
    this.timeframe = s.timeframe;
    this.tfMs = TF_MS[s.timeframe as Timeframe] ?? this.tfMs;
    if (s.drawingKey !== undefined) this.switchDrawings(s.drawingKey);
    if (s.ew) this.ewState = s.ew;
    if (s.patterns) {
      this.patternBook.clear();
      this.patternBook.add(s.patterns);
      this.notifyPatterns();
    }
    this.col = new Map(s.columns.map((c, i) => [`${c.indicator}.${c.output}`, i]));
    this.ha = {
      o: this.col.get("ha.o") ?? -1,
      h: this.col.get("ha.h") ?? -1,
      l: this.col.get("ha.l") ?? -1,
      c: this.col.get("ha.c") ?? -1,
    };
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
    this.buildIndicators(s.meta);
    this.applyPriceFormat();
    const n = this.t.length;
    if (keepRange) {
      // Older bars were added in front (or indicators changed): keep the same bars on screen.
      const vis = { from: keepRange.from + prepended, to: keepRange.to + prepended };
      const [a, b] = this.plan(vis);
      this.setWindow(a, b, vis);
    } else {
      const vis = n > 0 ? { from: Math.max(0, n - INITIAL_VISIBLE_BARS), to: n + 6 } : null;
      this.setWindow(Math.max(0, n - INITIAL_WINDOW), n - 1, vis);
    }
    this.nearStartArmed = true;
    this.hover = null;
    this.scheduleLegend();
    requestAnimationFrame(() => this.positionLegends());
  }

  applyUpdates(updates: readonly BarUpdate[]): boolean {
    this.counters.updates = (this.counters.updates ?? 0) + updates.length;
    const lastPlotted = this.bucketStart(this.winB);
    const dirty = new Set<number>();
    for (const u of updates) {
      const following = this.winB === this.t.length - 1;
      const i = this.upsert(u);
      if (i < 0) continue;
      if (following && i === this.winB + 1) this.winB = i; // a new bar at the live edge
      if (i < this.winA || i > this.winB) continue; // outside the drawn window: mirror only
      dirty.add(this.bucketStart(i));
    }
    for (const i of [...dirty].sort((a, b) => a - b)) this.pushPoint(i, i < lastPlotted);
    if (this.hover === null) this.scheduleLegend();
    return dirty.size > 0;
  }

  private pushPoint(i: number, historical: boolean): void {
    const end = this.bucketEnd(i);
    const time = ts(this.t[i] as number);
    this.price?.update(this.pricePoint(i, time), historical);
    const comparison = this.comparison;
    if (comparison) {
      if (comparison.factor === null && comparison.values.has(this.t[end] as number)) this.drawComparison();
      else this.updateComparisonBucket(i, historical);
    }
    this.vol.update(this.volPoint(i, time), historical);
    let signal = false;
    for (const r of this.inds) {
      for (const o of r.outs) {
        if (o.kind === "histogram") (o.series as ISeriesApi<"Histogram">).update(this.histPoint(end, time, o.col), historical);
        else (o.series as ISeriesApi<"Line">).update(this.linePoint(end, time, o.col), historical);
      }
      if (this.stride === 1 && r.markerCol >= 0 && this.at(i, r.markerCol) !== 0 && Number.isFinite(this.at(i, r.markerCol))) signal = true;
    }
    if (signal) this.rebuildMarkers();
  }

  /** Visible range in mirror indices (null before data). */
  private visibleMirror(): { from: number; to: number } | null {
    const r = this.chart.timeScale().getVisibleLogicalRange();
    return r ? { from: this.mirrorIndex(r.from), to: this.mirrorIndex(r.to) } : null;
  }

  private plotIndex(mirror: number): number { return (mirror - this.winA) / this.stride; }
  private mirrorIndex(plot: number): number { return this.winA + plot * this.stride; }
  private bucketStart(index: number): number { return this.mirrorIndex(Math.floor(this.plotIndex(index))); }
  private bucketEnd(start: number): number { return Math.min(this.winB, start + this.stride - 1); }
  private renderedCount(): number { return Math.ceil((this.winB - this.winA + 1) / this.stride); }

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
    let stride = 1;
    while (b - a + 1 > MAX_RENDERED_POINTS * stride) stride *= 2;
    const resolutionChanged = stride !== this.stride;
    this.stride = stride;
    this.winA = Math.floor(a / stride) * stride;
    this.winB = b;
    this.setAllData();
    const scale = this.chart.timeScale();
    if (resolutionChanged) scale.applyOptions({ minBarSpacing: MIN_BAR_SPACING * stride });
    if (vis) scale.setVisibleLogicalRange({ from: this.plotIndex(vis.from), to: this.plotIndex(vis.to) });
  }

  /** After panning/zooming: move the window when the view nears its edges, or shrink it. */
  private checkWindow(): void {
    this.rewindowTimer = null;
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
    if (this.price) this.chart.removeSeries(this.price); // detaches the drawings primitive and markers
    this.price = null;
    this.markers = null;
    this.addPriceSeries();
    this.applyPriceFormat();
    this.setPriceData();
    this.rebuildMarkers();
    if (range) this.chart.timeScale().setVisibleLogicalRange(range);
  }

  setColorMode(mode: ColorMode): void {
    if (this.pal === PALETTES[mode]) return;
    this.mode = mode;
    this.pal = PALETTES[mode];
    this.price?.applyOptions(this.priceOptions());
    for (const r of this.inds) {
      for (const o of r.outs) {
        const st = r.meta.styles[o.name];
        if (st && o.kind === "line") o.series.applyOptions({ color: this.roleColor(st.color) });
      }
    }
    this.setAllData();
    this.buildLegends(); // swatches follow the palette
    this.drawPrim.redraw();
  }

  setScaleMode(mode: ScaleMode): void {
    if (mode === this.scaleMode) return;
    this.scaleMode = mode;
    this.chart.priceScale("right", PANE_PRICE).applyOptions({ mode: SCALE[mode] });
  }

  setOverlay(ov: VerdictOverlay | null): void {
    this.overlay = ov;
    this.overlayPrim.redraw();
  }

  overlayItems(): number {
    return this.overlay?.items.length ?? 0;
  }

  priceScaleMode(): number {
    return this.chart.priceScale("right", PANE_PRICE).options().mode;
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
      case "up": {
        const ps = this.chart.priceScale("right", PANE_PRICE);
        const cur = ps.options().scaleMargins ?? { top: 0.08, bottom: 0.06 };
        ps.applyOptions({
          scaleMargins: {
            top: Math.max(0.01, cur.top - 0.04),
            bottom: Math.min(0.8, cur.bottom + 0.04),
          },
        });
        break;
      }
      case "down": {
        const ps = this.chart.priceScale("right", PANE_PRICE);
        const cur = ps.options().scaleMargins ?? { top: 0.08, bottom: 0.06 };
        ps.applyOptions({
          scaleMargins: {
            top: Math.min(0.8, cur.top + 0.04),
            bottom: Math.max(0.01, cur.bottom - 0.04),
          },
        });
        break;
      }
      case "zoomIn":
        scale.applyOptions({ barSpacing: Math.min(60, opts.barSpacing * 1.25) });
        break;
      case "zoomOut":
        scale.applyOptions({ barSpacing: Math.max(0.5, opts.barSpacing / 1.25) });
        break;
      case "reset": {
        const n = this.t.length;
        scale.applyOptions({ barSpacing: 7 });
        this.chart.priceScale("right", PANE_PRICE).applyOptions({
          autoScale: true,
          scaleMargins: { top: 0.08, bottom: 0.06 },
        });
        // Back to the live edge with the default window and view.
        this.setWindow(Math.max(0, n - INITIAL_WINDOW), n - 1, { from: Math.max(0, n - INITIAL_VISIBLE_BARS), to: n + 6 });
        break;
      }
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.legendRaf);
    cancelAnimationFrame(this.patternRaf);
    if (this.rewindowTimer) clearTimeout(this.rewindowTimer);
    this.flushSave();
    this.drawController.destroy();
    this.ro.disconnect();
    window.removeEventListener(TIME_CHANGE, this.updateTimeZone);
    this.host.removeEventListener("pointerup", this.onPointerUp);
    this.chart.unsubscribeCrosshairMove(this.onCrosshair);
    this.chart.timeScale().unsubscribeVisibleLogicalRangeChange(this.onRange);
    this.clearComparison();
    this.chart.remove();
    this.root.remove();
    this.legendLayer.remove();
  }

  // ---- drawings ----------------------------------------------------------------------------

  /** Chart coordinates for the drawings layer: time <-> bar index (fractional) <-> pixel. */
  private mapper(): Mapper | null {
    if (!this.price || this.t.length === 0) return null;
    const scale = this.chart.timeScale();
    const price = this.price;
    const size = this.chart.paneSize(PANE_PRICE);
    return {
      width: size.width,
      height: size.height,
      tfMs: this.tfMs,
      x: (t) => {
        const x = scale.logicalToCoordinate(this.plotIndex(timeToLogical(this.t, this.tfMs, t)) as Logical);
        return x === null ? null : (x as number);
      },
      y: (p) => {
        const y = price.priceToCoordinate(p);
        return y === null ? null : (y as number);
      },
      t: (x) => {
        const l = scale.coordinateToLogical(x);
        return l === null ? null : logicalToTime(this.t, this.tfMs, this.mirrorIndex(l as number));
      },
      p: (y) => {
        const p = price.coordinateToPrice(y);
        return p === null ? null : (p as number);
      },
    };
  }

  /** Save the current instrument's drawings and load the new one's. */
  private switchDrawings(key: string): void {
    if (key === this.drawKey) return;
    this.flushSave();
    this.drawKey = key;
    this.drawController.setTool(null);
    this.drawLoading = true;
    this.drawStore.load(this.storage() ? loadDrawings(this.storage() as Storage, key) : []);
    this.drawLoading = false;
  }

  private storage(): Storage | null {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  private scheduleSave(): void {
    if (this.drawLoading || this.drawKey === null) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), 400);
  }

  private flushSave(): void {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const s = this.storage();
    if (s && this.drawKey !== null) saveDrawings(s, this.drawKey, this.drawStore.list);
  }

  // ---- series construction -------------------------------------------------------------

  private roleColor(role: ColorRole): string {
    switch (role) {
      case "ink":
        return this.pal.line;
      case "accent":
        return this.pal.accent;
      case "muted":
        return "rgba(233, 238, 246, 0.5)";
      case "dim":
        return "rgba(233, 238, 246, 0.3)";
      case "up":
        return this.pal.lineUp;
      case "down":
        return this.pal.lineDown;
    }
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
    if (this.style === "line") this.price = this.chart.addSeries(LineSeries, opts, PANE_PRICE);
    else if (this.style === "area") this.price = this.chart.addSeries(AreaSeries, opts, PANE_PRICE);
    else this.price = this.chart.addSeries(CandlestickSeries, opts, PANE_PRICE);
    this.chart.priceScale("right", PANE_PRICE).applyOptions({ scaleMargins: { top: 0.08, bottom: 0.06 }, mode: SCALE[this.scaleMode] });
    this.price.attachPrimitive(this.patternPrim);
    this.price.attachPrimitive(this.overlayPrim);
    this.price.attachPrimitive(this.drawPrim);
    this.markers = createSeriesMarkers(this.price, []);
  }

  private priceFormat() {
    return { type: "price" as const, precision: this.precision, minMove: 10 ** -this.precision };
  }

  private applyPriceFormat(): void {
    const priceFormat = this.priceFormat();
    this.price?.applyOptions({ priceFormat });
    for (const r of this.inds) {
      const f = this.formatFor(r.meta);
      for (const o of r.outs) o.series.applyOptions({ priceFormat: f });
    }
  }

  /** Axis format per indicator: price decimals for price-scale values, 2 decimals for bounded oscillators. */
  private formatFor(meta: IndicatorMeta) {
    if (meta.pane === "price" || meta.id.startsWith("macd")) return this.priceFormat();
    if (meta.id === "obv" || meta.id === "vdelta" || meta.id === "cvd") return { type: "volume" as const };
    return { type: "price" as const, precision: 2, minMove: 0.01 };
  }

  private applyStretch(ownPanes: number): void {
    const panes = this.chart.panes();
    panes.forEach((p, i) => {
      if (i === PANE_PRICE) p.setStretchFactor(0.6);
      else if (i === PANE_VOLUME) p.setStretchFactor(0.12);
      else p.setStretchFactor(0.14);
    });
    void ownPanes;
  }

  /** Create or replace indicator series when the set of indicators changed. */
  private buildIndicators(meta: readonly IndicatorMeta[]): void {
    const sig = meta.map((m) => m.id).join("|");
    if (sig === this.indSig && this.inds.length === meta.length) {
      // Same indicators (new data only): refresh metadata and column indices.
      this.inds.forEach((r, k) => {
        r.meta = meta[k] as IndicatorMeta;
        for (const o of r.outs) o.col = this.col.get(`${r.meta.id}.${o.name}`) ?? -1;
        r.markerCol = r.meta.styles.signal?.kind === "marker" ? (this.col.get(`${r.meta.id}.signal`) ?? -1) : -1;
      });
      this.buildLegends();
      return;
    }
    this.indSig = sig;
    for (const r of this.inds) for (const o of r.outs) this.chart.removeSeries(o.series);
    this.inds = [];
    let nextPane = FIRST_OWN_PANE;
    for (const m of meta) {
      const pane = m.pane === "price" ? PANE_PRICE : m.pane === "own" ? nextPane++ : -1;
      const r: IndRuntime = { meta: m, pane: Math.max(0, pane), outs: [], parts: [], values: null, markerCol: -1 };
      const fmt = this.formatFor(m);
      let guideHost: ISeriesApi<"Line"> | ISeriesApi<"Histogram"> | null = null;
      for (const name of m.outputs) {
        const st: OutputStyle | undefined = m.styles[name];
        const col = this.col.get(`${m.id}.${name}`) ?? -1;
        if (!st || st.kind === "hidden" || col < 0) continue;
        if (st.kind === "marker") {
          r.markerCol = col;
          continue;
        }
        if (pane < 0) continue;
        const bounds = m.range ? { priceRange: { minValue: m.range.min, maxValue: m.range.max } } : null;
        const common = {
          priceFormat: fmt,
          priceLineVisible: false,
          lastValueVisible: !!st.axisValue,
          ...(bounds ? { autoscaleInfoProvider: () => bounds } : {}),
        };
        if (st.kind === "histogram") {
          const series = this.chart.addSeries(HistogramSeries, common, pane);
          r.outs.push({ name, kind: "histogram", series, col });
          guideHost ??= series;
        } else {
          const series = this.chart.addSeries(
            LineSeries,
            {
              ...common,
              color: this.roleColor(st.color),
              lineWidth: st.width ?? 1,
              lineStyle: st.dash === "dashed" ? LineStyle.Dashed : st.dash === "dotted" ? LineStyle.Dotted : LineStyle.Solid,
              crosshairMarkerVisible: false,
            },
            pane,
          );
          r.outs.push({ name, kind: "line", series, col });
          guideHost ??= series;
        }
      }
      if (guideHost && m.pane === "own") {
        for (const g of m.guides ?? []) {
          guideHost.createPriceLine({ price: g, color: CHART_CHROME.guide, lineWidth: 1, lineStyle: g === 50 ? LineStyle.Dotted : LineStyle.Dashed, axisLabelVisible: false, title: "" });
        }
      }
      r.parts = this.legendParts(m);
      this.inds.push(r);
    }
    this.applyStretch(nextPane - FIRST_OWN_PANE);
    this.buildLegends();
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

  private at(i: number, col: number): number {
    return col < 0 ? Number.NaN : (this.ind[col]?.[i] ?? Number.NaN);
  }

  private pricePoint(i: number, time: UTCTimestamp) {
    const end = this.bucketEnd(i);
    if (this.style === "line" || this.style === "area") return { time, value: this.c[end] as number };
    const heikin = this.style === "heikin-ashi";
    return { time, ...this.bucketOhlc(i, end, heikin) };
  }

  private bucketOhlc(i: number, end: number, heikin = false) {
    const open = heikin ? this.at(i, this.ha.o) : this.o[i] as number;
    const close = heikin ? this.at(end, this.ha.c) : this.c[end] as number;
    let high = heikin ? this.at(i, this.ha.h) : this.h[i] as number;
    let low = heikin ? this.at(i, this.ha.l) : this.l[i] as number;
    for (let k = i + 1; k <= end; k++) {
      high = Math.max(high, heikin ? this.at(k, this.ha.h) : this.h[k] as number);
      low = Math.min(low, heikin ? this.at(k, this.ha.l) : this.l[k] as number);
    }
    return { open, high, low, close };
  }

  private volPoint(i: number, time: UTCTimestamp) {
    const end = this.bucketEnd(i);
    const up = (this.c[end] as number) >= (this.o[i] as number);
    let value = this.v[i] as number;
    for (let k = i + 1; k <= end; k++) value += this.v[k] as number;
    return { time, value, color: up ? this.pal.volUp : this.pal.volDown };
  }

  private linePoint(i: number, time: UTCTimestamp, col: number) {
    const x = this.at(i, col);
    return Number.isFinite(x) ? { time, value: x } : { time };
  }

  /** Histogram shaded by sign and slope: strong when expanding, faint when contracting. */
  private histPoint(i: number, time: UTCTimestamp, col: number) {
    const x = this.at(i, col);
    if (!Number.isFinite(x)) return { time };
    const prev = i > 0 ? this.at(i - 1, col) : Number.NaN;
    const expanding = !Number.isFinite(prev) || Math.abs(x) >= Math.abs(prev);
    const base = x >= 0 ? this.pal.histUp : this.pal.histDown;
    return { time, value: x, color: expanding ? base : base.replace(/[\d.]+\)$/, "0.25)") };
  }

  private setPriceData(): void {
    this.counters.priceData = (this.counters.priceData ?? 0) + 1;
    const m = this.renderedCount();
    const price = new Array(m);
    for (let k = 0; k < m; k++) {
      const i = this.mirrorIndex(k);
      price[k] = this.pricePoint(i, ts(this.t[i] as number));
    }
    this.price?.setData(price);
  }

  private setAllData(): void {
    this.counters.fullData = (this.counters.fullData ?? 0) + 1;
    this.setPriceData();
    this.drawComparison();
    const m = this.renderedCount();
    const vol = new Array(m);
    for (let k = 0; k < m; k++) {
      const i = this.mirrorIndex(k);
      vol[k] = this.volPoint(i, ts(this.t[i] as number));
    }
    this.vol.setData(vol);
    for (const r of this.inds) {
      for (const o of r.outs) {
        const data = new Array(m);
        for (let k = 0; k < m; k++) {
          const start = this.mirrorIndex(k);
          const time = ts(this.t[start] as number);
          const end = this.bucketEnd(start);
          data[k] = o.kind === "histogram" ? this.histPoint(end, time, o.col) : this.linePoint(end, time, o.col);
        }
        o.series.setData(data);
      }
    }
    this.rebuildMarkers();
  }

  private drawComparison(): void {
    const comparison = this.comparison;
    if (!comparison) return;
    if (comparison.factor === null) {
      for (let i = 0; i < this.t.length; i++) {
        const close = comparison.values.get(this.t[i] as number);
        const base = this.c[i] as number;
        if (close !== undefined && close > 0 && base > 0) {
          comparison.factor = base / close;
          break;
        }
      }
    }
    let plotted = 0;
    const data = Array.from({ length: this.renderedCount() }, (_, offset) => {
      const point = this.comparisonPoint(comparison, this.mirrorIndex(offset));
      if ("value" in point) plotted++;
      return point;
    });
    comparison.series.setData(data);
    this.counters.comparisonSnapshotPoints = plotted;
  }

  private comparisonPoint(comparison: NonNullable<LwcEngine["comparison"]>, start: number) {
    const time = ts(this.t[start] as number);
    const value = comparison.values.get(this.t[this.bucketEnd(start)] as number);
    return value === undefined || comparison.factor === null ? { time } : { time, value: value * comparison.factor };
  }

  private updateComparisonBucket(start: number, historical = this.bucketEnd(start) < this.winB): void {
    const comparison = this.comparison;
    if (comparison) comparison.series.update(this.comparisonPoint(comparison, start), historical);
  }

  /** Arrows for marker outputs (RSI divergence). A marker sits on the bar that confirmed the signal. */
  private rebuildMarkers(): void {
    if (!this.markers) return;
    if (this.stride > 1) {
      this.markers.setMarkers([]);
      return;
    }
    const out: SeriesMarker<Time>[] = [];
    for (const r of this.inds) {
      if (r.markerCol < 0) continue;
      const col = this.ind[r.markerCol];
      if (!col) continue;
      for (let i = this.winA; i <= this.winB; i++) {
        const sgn = col[i];
        if (sgn !== 1 && sgn !== -1) continue;
        out.push({
          time: ts(this.t[i] as number),
          position: sgn === 1 ? "belowBar" : "aboveBar",
          shape: sgn === 1 ? "arrowUp" : "arrowDown",
          color: sgn === 1 ? this.pal.lineUp : this.pal.lineDown,
          text: sgn === 1 ? "Bull div" : "Bear div",
        });
      }
    }
    if (this.patternLayers.has("candle") && this.winB >= this.winA) {
      const a = this.t[this.winA] as number;
      const b = this.t[this.winB] as number;
      for (const e of this.patternBook.between<Extract<PatternEvent, { layer: "candle" }>>("candle", a, b)) {
        if (e.kind === "inside-bar") continue; // too frequent to mark; it stays in the list
        out.push({
          time: ts(e.t),
          position: e.dir === "bull" ? "belowBar" : "aboveBar",
          shape: e.dir === "bull" ? "arrowUp" : e.dir === "bear" ? "arrowDown" : "circle",
          color: e.dir === "bull" ? this.pal.lineUp : e.dir === "bear" ? this.pal.lineDown : this.pal.accent,
          text: CANDLE_LABEL[e.kind] ?? e.kind,
        });
      }
    }
    out.sort((x, y) => (x.time as number) - (y.time as number));
    this.markers.setMarkers(out.length > MAX_MARKERS ? out.slice(-MAX_MARKERS) : out);
  }

  // ---- legend ----------------------------------------------------------------------------

  /** What the legend shows for an indicator at a bar. */
  private legendParts(m: IndicatorMeta): LegendPart[] {
    const col = (o: string): number => this.col.get(`${m.id}.${o}`) ?? -1;
    const fmt = (i: number, o: string, f: (x: number) => string): string => {
      const x = this.at(i, col(o));
      return Number.isFinite(x) ? f(x) : "—";
    };
    const price = (x: number): string => this.priceFmt.format(x);
    const two = (x: number): string => this.twoFmt.format(x);
    if (m.id.startsWith("supertrend")) {
      return [
        {
          name: null,
          read: (i) => {
            const up = this.at(i, col("up"));
            const down = this.at(i, col("down"));
            if (Number.isFinite(up)) return `up ${price(up)}`;
            if (Number.isFinite(down)) return `down ${price(down)}`;
            return "—";
          },
        },
      ];
    }
    if (m.id.startsWith("bollinger")) {
      return [
        { name: "mid", read: (i) => fmt(i, "mid", price) },
        { name: "upper", read: (i) => fmt(i, "upper", price) },
        { name: "lower", read: (i) => fmt(i, "lower", price) },
        { name: "%B", read: (i) => fmt(i, "pctB", two) },
        { name: "bandwidth", read: (i) => fmt(i, "bandwidth", (x) => `${this.twoFmt.format(x * 100)}%`) },
        { name: null, read: (i) => (this.at(i, col("squeeze")) === 1 ? "squeeze" : "") },
      ];
    }
    if (m.id === "vdelta" || m.id === "cvd") {
      // Taker buy/sell split: only some feeds have it. Say so instead of leaving a blank.
      return [{ name: null, read: (i) => fmt(i, "value", (x) => this.volFmt.format(x)).replace("—", "n/a (no buy/sell split on this feed)") }];
    }
    const f = m.id === "obv" ? (x: number) => this.volFmt.format(x) : m.pane === "price" || m.id.startsWith("macd") ? price : two;
    const shown = m.outputs.filter((o) => !LEGEND_SKIP.has(o) && m.styles[o] && m.styles[o]?.kind !== "marker");
    return shown.map((o) => ({ name: shown.length > 1 ? o : null, read: (i: number) => fmt(i, o, f) }));
  }

  /** Rebuild the legend DOM: one stack per pane, one row per indicator. */
  private buildLegends(): void {
    this.legendLayer.replaceChildren();
    this.stacks = [];
    const stack = (pane: number): HTMLDivElement => {
      let s = this.stacks[pane];
      if (!s) {
        s = document.createElement("div");
        s.className = "legend-pane";
        this.legendLayer.append(s);
        this.stacks[pane] = s;
      }
      return s;
    };
    const row = (pane: number, parts: (string | Node)[]): HTMLSpanElement => {
      const el = document.createElement("div");
      el.className = "legend";
      const values = document.createElement("span");
      values.className = "vals";
      el.append(...parts, values);
      stack(pane).append(el);
      return values;
    };
    this.priceLegend = row(PANE_PRICE, [`${this.symbol} · ${this.timeframe}`]);
    this.volLegend = row(PANE_VOLUME, ["Volume"]);
    for (const r of this.inds) {
      if (r.meta.pane === "none") continue;
      const label = document.createElement("span");
      label.className = "ind-label";
      for (const o of r.outs) {
        const st = r.meta.styles[o.name];
        if (!st || st.kind === "marker") continue;
        const sw = document.createElement("span");
        sw.className = "swatch";
        sw.style.background = this.roleColor(st.color);
        label.append(sw);
      }
      label.append(r.meta.label);
      const parts: (string | Node)[] = [label];
      if (r.meta.lag) {
        const chip = document.createElement("span");
        chip.className = "lag";
        chip.textContent = r.meta.lag.label;
        chip.title = `${r.meta.lag.detail} Closed-bar values never repaint; only the forming bar updates.`;
        parts.push(chip);
      }
      r.values = row(r.pane, parts);
    }
    this.positionLegends();
  }

  private onCrosshair = (p: MouseEventParams<Time>): void => {
    if (p.time === undefined || p.point === undefined) {
      this.hover = null;
    } else {
      const i = lowerBound(this.t, (p.time as number) * 1000);
      this.hover = i < this.t.length ? i : null;
    }
    this.scheduleLegend();
    if (p.sourceEvent || p.time === undefined) this.syncListener?.crosshair(p.time === undefined ? null : Number(p.time) * 1000);
  };

  /** Ask for older history once per snapshot when fewer than 40 bars remain to the left. */
  private onRange = (r: LogicalRange | null): void => {
    if (!r || this.t.length === 0) return;
    if (this.syncListener) {
      const range = this.visibleTimeRange();
      if (range) this.syncListener.range(range);
    }
    if (!this.rewindowTimer) this.rewindowTimer = setTimeout(() => this.checkWindow(), 60);
    if (!this.nearStartArmed) return;
    // Page in older history only while browsing (zoomed in). Zoomed all the way out, every
    // page would land at the left edge again and keep loading.
    if (this.mirrorIndex(r.from) < 40 && (r.to - r.from) * this.stride < 5_000) {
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
    const raw = this.hover ?? this.t.length - 1;
    if (raw < 0) return;
    const inWindow = raw >= this.winA && raw <= this.winB;
    const start = inWindow ? this.bucketStart(raw) : raw;
    const i = inWindow ? this.bucketEnd(start) : raw;
    const f = (x: number, fmt: Intl.NumberFormat) => (Number.isFinite(x) ? fmt.format(x) : "—");
    const p = this.priceFmt;
    const { open: o, close: c, high, low } = this.bucketOhlc(start, i);
    const chg = o ? ((c - o) / o) * 100 : 0;
    if (this.priceLegend) {
      this.priceLegend.textContent = `O ${f(o, p)}  H ${f(high, p)}  L ${f(low, p)}  C ${f(c, p)}  ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`;
    }
    if (this.volLegend) this.volLegend.textContent = f(inWindow ? this.volPoint(start, ts(this.t[start] as number)).value : this.v[i] as number, this.volFmt);
    for (const r of this.inds) {
      if (!r.values) continue;
      r.values.textContent = r.parts
        .map((part) => {
          const v = part.read(i);
          return v === "" ? "" : part.name ? `${part.name} ${v}` : v;
        })
        .filter((s) => s !== "")
        .join("  ");
    }
  }

  private positionLegends(): void {
    const base = this.root.getBoundingClientRect();
    this.chart.panes().forEach((pane, k) => {
      const el = pane.getHTMLElement();
      const s = this.stacks[k];
      if (!el || !s) return;
      s.style.top = `${el.getBoundingClientRect().top - base.top + 6}px`;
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
