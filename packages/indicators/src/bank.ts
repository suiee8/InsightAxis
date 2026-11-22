import { HeikinAshi } from "./heikin-ashi";
import { Hma } from "./hma";
import {
  lagInfoAdx,
  lagInfoAlma,
  lagInfoDivergence,
  lagInfoEma,
  lagInfoHma,
  lagInfoKama,
  lagInfoMacd,
  lagInfoObv,
  lagInfoRsi,
  lagInfoSma,
  lagInfoSupertrend,
  lagInfoT3,
  lagInfoCvd,
  lagInfoVolumeDelta,
  lagInfoVwap,
  lagInfoZlema,
  type LagInfo,
} from "./lag";
import { Alma, Kama, T3, Zlema } from "./lowlag";
import { Macd } from "./macd";
import { Rsi } from "./rsi";
import type { Bar, Streaming } from "./types";
import { Adx, Bollinger, Keltner, Supertrend } from "./volatility";
import { Cvd, Obv, RsiDivergence, VolumeDelta, Vwap, type VwapMode } from "./volume";

export type IndicatorSpec =
  | { kind: "hma"; period: number }
  | { kind: "alma"; period: number; offset: number; sigma: number }
  | { kind: "kama"; period: number; fast: number; slow: number }
  | { kind: "zlema"; period: number }
  | { kind: "t3"; period: number; vfactor: number }
  | { kind: "supertrend"; period: number; mult: number }
  | { kind: "bollinger"; period: number; mult: number; squeezeLookback: number }
  | { kind: "keltner"; emaPeriod: number; atrPeriod: number; mult: number }
  | { kind: "vwap"; mode: "session" }
  | { kind: "avwap"; anchor: number }
  | { kind: "rsi"; period: number }
  | { kind: "rsidiv"; rsiPeriod: number; left: number; right: number; maxBars: number }
  | { kind: "macd"; fast: number; slow: number; signal: number }
  | { kind: "adx"; period: number }
  | { kind: "obv" }
  | { kind: "vdelta" }
  | { kind: "cvd" }
  | { kind: "ha" };

export type ColorRole = "ink" | "accent" | "muted" | "dim" | "up" | "down";

export interface OutputStyle {
  /** line and histogram are drawn; marker outputs become chart markers; hidden outputs are data only. */
  kind: "line" | "histogram" | "marker" | "hidden";
  color: ColorRole;
  width?: 1 | 2 | 3;
  dash?: "dashed" | "dotted";
  /** Show the last value on the price axis. */
  axisValue?: boolean;
}

export interface IndicatorMeta {
  id: string;
  label: string;
  outputs: readonly string[];
  /** How each output is drawn; outputs not listed are hidden. */
  styles: Readonly<Record<string, OutputStyle>>;
  /** price: drawn over the candles. own: gets its own pane. none: data only (e.g. Heikin-Ashi). */
  pane: "price" | "own" | "none";
  /** Fixed value range for own panes (e.g. RSI 0..100). */
  range?: { min: number; max: number };
  /** Horizontal guide lines for own panes. */
  guides?: readonly number[];
  lag: LagInfo | null;
  /**
   * False for every indicator here: values on closed bars are final. Only the forming bar's
   * value moves, and it settles when the bar closes.
   */
  repaints: boolean;
}

/** Stable id for a spec, e.g. "hma:21" or "macd:12:26:9". */
export function specId(s: IndicatorSpec): string {
  switch (s.kind) {
    case "hma":
    case "zlema":
    case "rsi":
    case "adx":
      return `${s.kind}:${s.period}`;
    case "alma":
      return `alma:${s.period}:${s.offset}:${s.sigma}`;
    case "kama":
      return `kama:${s.period}:${s.fast}:${s.slow}`;
    case "t3":
      return `t3:${s.period}:${s.vfactor}`;
    case "supertrend":
      return `supertrend:${s.period}:${s.mult}`;
    case "bollinger":
      return `bollinger:${s.period}:${s.mult}`;
    case "keltner":
      return `keltner:${s.emaPeriod}:${s.atrPeriod}:${s.mult}`;
    case "vwap":
      return "vwap:session";
    case "avwap":
      return `avwap:${s.anchor}`;
    case "rsidiv":
      return `rsidiv:${s.rsiPeriod}:${s.left}:${s.right}`;
    case "macd":
      return `macd:${s.fast}:${s.slow}:${s.signal}`;
    case "obv":
      return "obv";
    case "vdelta":
      return "vdelta";
    case "cvd":
      return "cvd";
    case "ha":
      return "ha";
  }
}

/** A bar-driven plugin. Outputs are NaN while warming up. */
interface Plugin {
  readonly meta: IndicatorMeta;
  next(bar: Bar): readonly number[];
  peek(bar: Bar): readonly number[];
  clone(): Plugin;
}

const nn = (v: number | null | undefined): number => (v === null || v === undefined ? Number.NaN : v);

/** Adapts a Streaming<In, Out> to a Plugin: `feed` picks the input from the bar, `flat` flattens the output. */
function wrap<In, Out>(
  inst: Streaming<In, Out>,
  meta: IndicatorMeta,
  feed: (b: Bar) => In,
  flat: (v: Out | null) => number[],
): Plugin {
  return {
    meta,
    next: (b) => flat(inst.next(feed(b))),
    peek: (b) => flat(inst.peek(feed(b))),
    clone: () => wrap(inst.clone() as Streaming<In, Out>, meta, feed, flat),
  };
}

const close = (b: Bar): number => b.c;
const bar = (b: Bar): Bar => b;
const single = (v: number | null): number[] => [nn(v)];

function line(color: ColorRole, extra: Partial<OutputStyle> = {}): OutputStyle {
  return { kind: "line", color, width: 1, ...extra };
}

function overlay(
  id: string,
  label: string,
  outputs: string[],
  styles: Record<string, OutputStyle>,
  lag: LagInfo | null,
): IndicatorMeta {
  return { id, label, outputs, styles, pane: "price", lag, repaints: false };
}

function makePlugin(spec: IndicatorSpec): Plugin {
  const id = specId(spec);
  switch (spec.kind) {
    case "hma":
      return wrap(
        new Hma(spec.period),
        overlay(id, `HMA ${spec.period}`, ["value"], { value: line("accent", { width: 2 }) }, lagInfoHma(spec.period)),
        close,
        single,
      );
    case "alma":
      return wrap(
        new Alma(spec.period, spec.offset, spec.sigma),
        overlay(id, `ALMA ${spec.period}`, ["value"], { value: line("accent", { width: 2 }) }, lagInfoAlma(spec.period, spec.offset, spec.sigma)),
        close,
        single,
      );
    case "kama":
      return wrap(
        new Kama(spec.period, spec.fast, spec.slow),
        overlay(id, `KAMA ${spec.period}`, ["value"], { value: line("ink", { width: 2 }) }, lagInfoKama(spec.period, spec.fast, spec.slow)),
        close,
        single,
      );
    case "zlema":
      return wrap(
        new Zlema(spec.period),
        overlay(id, `ZLEMA ${spec.period}`, ["value"], { value: line("muted", { width: 2 }) }, lagInfoZlema(spec.period)),
        close,
        single,
      );
    case "t3":
      return wrap(
        new T3(spec.period, spec.vfactor),
        overlay(id, `T3 ${spec.period}`, ["value"], { value: line("accent", { width: 2, dash: "dashed" }) }, lagInfoT3(spec.period, spec.vfactor)),
        close,
        single,
      );
    case "supertrend":
      return wrap(
        new Supertrend(spec.period, spec.mult),
        overlay(
          id,
          `Supertrend ${spec.period} ${spec.mult}`,
          ["up", "down", "dir"],
          { up: line("up", { width: 2 }), down: line("down", { width: 2 }), dir: { kind: "hidden", color: "ink" } },
          lagInfoSupertrend(spec.period, spec.mult),
        ),
        bar,
        (v) => (v ? [v.up, v.down, v.dir] : [Number.NaN, Number.NaN, Number.NaN]),
      );
    case "bollinger":
      return wrap(
        new Bollinger(spec.period, spec.mult, spec.squeezeLookback),
        overlay(
          id,
          `Bollinger ${spec.period} ${spec.mult}`,
          ["mid", "upper", "lower", "pctB", "bandwidth", "squeeze"],
          {
            mid: line("muted", { dash: "dotted" }),
            upper: line("ink"),
            lower: line("ink"),
            pctB: { kind: "hidden", color: "ink" },
            bandwidth: { kind: "hidden", color: "ink" },
            squeeze: { kind: "hidden", color: "ink" },
          },
          lagInfoSma(spec.period, "Bollinger midline (SMA)"),
        ),
        close,
        (v) => (v ? [v.mid, v.upper, v.lower, v.pctB, v.bandwidth, v.squeeze] : Array<number>(6).fill(Number.NaN)),
      );
    case "keltner":
      return wrap(
        new Keltner(spec.emaPeriod, spec.atrPeriod, spec.mult),
        overlay(
          id,
          `Keltner ${spec.emaPeriod} ${spec.atrPeriod} ${spec.mult}`,
          ["mid", "upper", "lower"],
          { mid: line("muted", { dash: "dotted" }), upper: line("accent"), lower: line("accent") },
          lagInfoEma(spec.emaPeriod, "Keltner midline (EMA)"),
        ),
        bar,
        (v) => (v ? [v.mid, v.upper, v.lower] : Array<number>(3).fill(Number.NaN)),
      );
    case "vwap":
      return wrap(
        new Vwap({ kind: "session" } satisfies VwapMode),
        overlay(id, "VWAP (UTC session)", ["value"], { value: line("ink", { width: 2, dash: "dashed" }) }, lagInfoVwap("Session")),
        bar,
        single,
      );
    case "avwap":
      return wrap(
        new Vwap({ kind: "anchored", anchor: spec.anchor }),
        overlay(id, "Anchored VWAP", ["value"], { value: line("accent", { width: 2, dash: "dashed" }) }, lagInfoVwap("Anchored")),
        bar,
        single,
      );
    case "rsi":
      return wrap(
        new Rsi(spec.period),
        {
          id,
          label: `RSI ${spec.period}`,
          outputs: ["value"],
          styles: { value: line("ink", { axisValue: true }) },
          pane: "own",
          range: { min: 0, max: 100 },
          guides: [30, 50, 70],
          lag: lagInfoRsi(spec.period),
          repaints: false,
        },
        close,
        single,
      );
    case "rsidiv":
      return wrap(
        new RsiDivergence(spec.rsiPeriod, spec.left, spec.right, spec.maxBars),
        {
          id,
          label: `RSI divergence ${spec.rsiPeriod}`,
          outputs: ["signal", "pivotBack"],
          styles: { signal: { kind: "marker", color: "ink" }, pivotBack: { kind: "hidden", color: "ink" } },
          pane: "none",
          lag: lagInfoDivergence(spec.right),
          repaints: false,
        },
        bar,
        (v) => (v ? [v.signal, v.pivotBack] : [0, 0]),
      );
    case "macd":
      return wrap(
        new Macd(spec.fast, spec.slow, spec.signal),
        {
          id,
          label: `MACD ${spec.fast} ${spec.slow} ${spec.signal}`,
          outputs: ["macd", "signal", "hist", "slope"],
          styles: {
            macd: line("ink"),
            signal: line("accent"),
            hist: { kind: "histogram", color: "ink" },
            slope: { kind: "hidden", color: "ink" },
          },
          pane: "own",
          guides: [0],
          lag: lagInfoMacd(spec.fast, spec.slow, spec.signal),
          repaints: false,
        },
        close,
        (v) => (v ? [v.macd, nn(v.signal), nn(v.hist), nn(v.slope)] : Array<number>(4).fill(Number.NaN)),
      );
    case "adx":
      return wrap(
        new Adx(spec.period),
        {
          id,
          label: `ADX ${spec.period}`,
          outputs: ["adx", "plusDi", "minusDi"],
          styles: { adx: line("ink", { width: 2 }), plusDi: line("up"), minusDi: line("down") },
          pane: "own",
          range: { min: 0, max: 100 },
          guides: [20, 40],
          lag: lagInfoAdx(spec.period),
          repaints: false,
        },
        bar,
        (v) => (v ? [nn(v.adx), v.plusDi, v.minusDi] : Array<number>(3).fill(Number.NaN)),
      );
    case "obv":
      return wrap(
        new Obv(),
        {
          id,
          label: "OBV",
          outputs: ["value"],
          styles: { value: line("ink", { axisValue: true }) },
          pane: "own",
          lag: lagInfoObv,
          repaints: false,
        },
        bar,
        (v) => [nn(v)],
      );
    case "vdelta":
      return wrap(
        new VolumeDelta(),
        {
          id,
          label: "Volume delta",
          outputs: ["value"],
          styles: { value: { kind: "histogram", color: "ink" } },
          pane: "own",
          guides: [0],
          lag: lagInfoVolumeDelta,
          repaints: false,
        },
        bar,
        single,
      );
    case "cvd":
      return wrap(
        new Cvd(),
        {
          id,
          label: "CVD (UTC session)",
          outputs: ["value"],
          styles: { value: line("ink", { width: 2, axisValue: true }) },
          pane: "own",
          guides: [0],
          lag: lagInfoCvd,
          repaints: false,
        },
        bar,
        single,
      );
    case "ha":
      return wrap(
        new HeikinAshi(),
        {
          id,
          label: "Heikin-Ashi",
          outputs: ["o", "h", "l", "c"],
          styles: {},
          pane: "none",
          lag: null,
          repaints: false,
        },
        bar,
        (v) => (v ? [v.o, v.h, v.l, v.c] : Array<number>(4).fill(Number.NaN)),
      );
  }
}

export interface Column {
  indicator: string;
  output: string;
}

/**
 * Runs a set of indicators over one bar stream.
 *
 * - `load(bars)` computes history in one O(N) pass (the last bar may be forming).
 * - `commit(bar)` advances on a newly closed bar, keeping one-bar undo.
 * - `amend(bar)` replaces the last committed bar (venue correction) via the undo copy.
 * - `peek(bar)` evaluates the forming bar without touching committed state.
 */
export class IndicatorBank {
  readonly specs: readonly IndicatorSpec[];
  readonly meta: readonly IndicatorMeta[];
  readonly columns: readonly Column[];
  private plugins: Plugin[];
  private undo: Plugin[] | null = null;
  private lastT = Number.NEGATIVE_INFINITY;

  constructor(specs: readonly IndicatorSpec[]) {
    const seen = new Set<string>();
    this.specs = specs.filter((s) => {
      const id = specId(s);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    this.plugins = this.specs.map(makePlugin);
    this.meta = this.plugins.map((p) => p.meta);
    this.columns = this.plugins.flatMap((p) => p.meta.outputs.map((o) => ({ indicator: p.meta.id, output: o })));
  }

  get lastCommittedTime(): number {
    return this.lastT;
  }

  /** Reset and compute every column for `bars` (ascending, unique `t`). */
  load(bars: readonly Bar[]): Float64Array[] {
    this.plugins = this.specs.map(makePlugin);
    this.undo = null;
    this.lastT = Number.NEGATIVE_INFINITY;
    const cols = this.columns.map(() => new Float64Array(bars.length));
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i] as Bar;
      const isLast = i === bars.length - 1;
      if (!b.closed && !isLast) throw new Error(`IndicatorBank.load: forming bar at index ${i} is not last`);
      if (b.t <= this.lastT) throw new Error(`IndicatorBank.load: bars must be ascending and unique (index ${i})`);
      // Keep the one-bar undo copy only for the final committed bar.
      const values = b.closed ? this.advance(b, isLast || i === bars.length - 2) : this.peek(b);
      for (let c = 0; c < cols.length; c++) (cols[c] as Float64Array)[i] = values[c] as number;
    }
    return cols;
  }

  commit(b: Bar): number[] {
    if (b.t <= this.lastT) throw new Error(`IndicatorBank.commit: t=${b.t} is not after ${this.lastT}`);
    return this.advance(b, true);
  }

  amend(b: Bar): number[] {
    if (b.t !== this.lastT || this.undo === null) {
      throw new Error(`IndicatorBank.amend: can only amend the last committed bar (${this.lastT})`);
    }
    this.plugins = this.undo.map((p) => p.clone());
    return this.flatten(this.plugins.map((p) => p.next(b)));
  }

  peek(b: Bar): number[] {
    return this.flatten(this.plugins.map((p) => p.peek(b)));
  }

  private advance(b: Bar, keepUndo: boolean): number[] {
    this.undo = keepUndo ? this.plugins.map((p) => p.clone()) : null;
    this.lastT = b.t;
    return this.flatten(this.plugins.map((p) => p.next(b)));
  }

  private flatten(parts: (readonly number[])[]): number[] {
    const out: number[] = [];
    for (const p of parts) out.push(...p);
    return out;
  }
}
