import { HeikinAshi } from "./heikin-ashi";
import { Hma } from "./hma";
import { lagInfoHma, lagInfoMacd, lagInfoRsi, type LagInfo } from "./lag";
import { Macd } from "./macd";
import { Rsi } from "./rsi";
import type { Bar } from "./types";

export type IndicatorSpec =
  | { kind: "hma"; period: number }
  | { kind: "rsi"; period: number }
  | { kind: "macd"; fast: number; slow: number; signal: number }
  | { kind: "ha" };

export interface IndicatorMeta {
  id: string;
  label: string;
  outputs: readonly string[];
  /** Where the UI should draw it. */
  pane: "price" | "own";
  lag: LagInfo | null;
  /**
   * False for every indicator here: closed-bar values are final. Only the forming
   * bar's value moves, and it settles when the bar closes.
   */
  repaints: boolean;
}

/** A bar-driven plugin. Outputs are NaN while warming up. */
interface Plugin {
  readonly meta: IndicatorMeta;
  next(bar: Bar): readonly number[];
  peek(bar: Bar): readonly number[];
  clone(): Plugin;
}

const nn = (v: number | null): number => (v === null ? Number.NaN : v);

function makePlugin(spec: IndicatorSpec): Plugin {
  switch (spec.kind) {
    case "hma": {
      const meta: IndicatorMeta = {
        id: `hma:${spec.period}`,
        label: `HMA ${spec.period}`,
        outputs: ["value"],
        pane: "price",
        lag: lagInfoHma(spec.period),
        repaints: false,
      };
      const wrap = (h: Hma): Plugin => ({
        meta,
        next: (b) => [nn(h.next(b.c))],
        peek: (b) => [nn(h.peek(b.c))],
        clone: () => wrap(h.clone()),
      });
      return wrap(new Hma(spec.period));
    }
    case "rsi": {
      const meta: IndicatorMeta = {
        id: `rsi:${spec.period}`,
        label: `RSI ${spec.period}`,
        outputs: ["value"],
        pane: "own",
        lag: lagInfoRsi(spec.period),
        repaints: false,
      };
      const wrap = (r: Rsi): Plugin => ({
        meta,
        next: (b) => [nn(r.next(b.c))],
        peek: (b) => [nn(r.peek(b.c))],
        clone: () => wrap(r.clone()),
      });
      return wrap(new Rsi(spec.period));
    }
    case "macd": {
      const meta: IndicatorMeta = {
        id: `macd:${spec.fast}:${spec.slow}:${spec.signal}`,
        label: `MACD ${spec.fast} ${spec.slow} ${spec.signal}`,
        outputs: ["macd", "signal", "hist"],
        pane: "own",
        lag: lagInfoMacd(spec.fast, spec.slow, spec.signal),
        repaints: false,
      };
      const out = (v: ReturnType<Macd["next"]>): number[] =>
        v === null ? [Number.NaN, Number.NaN, Number.NaN] : [v.macd, nn(v.signal), nn(v.hist)];
      const wrap = (m: Macd): Plugin => ({
        meta,
        next: (b) => out(m.next(b.c)),
        peek: (b) => out(m.peek(b.c)),
        clone: () => wrap(m.clone()),
      });
      return wrap(new Macd(spec.fast, spec.slow, spec.signal));
    }
    case "ha": {
      const meta: IndicatorMeta = {
        id: "ha",
        label: "Heikin-Ashi",
        outputs: ["o", "h", "l", "c"],
        pane: "price",
        lag: null,
        repaints: false,
      };
      const out = (v: ReturnType<HeikinAshi["next"]>): number[] => [v.o, v.h, v.l, v.c];
      const wrap = (h: HeikinAshi): Plugin => ({
        meta,
        next: (b) => out(h.next(b)),
        peek: (b) => out(h.peek(b)),
        clone: () => wrap(h.clone()),
      });
      return wrap(new HeikinAshi());
    }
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
    this.specs = specs;
    this.plugins = specs.map(makePlugin);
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
      const bar = bars[i] as Bar;
      const isLast = i === bars.length - 1;
      if (!bar.closed && !isLast) throw new Error(`IndicatorBank.load: forming bar at index ${i} is not last`);
      if (bar.t <= this.lastT) throw new Error(`IndicatorBank.load: bars must be ascending and unique (index ${i})`);
      // Keep the one-bar undo copy only for the final committed bar.
      const values = bar.closed ? this.advance(bar, isLast || i === bars.length - 2) : this.peek(bar);
      for (let c = 0; c < cols.length; c++) (cols[c] as Float64Array)[i] = values[c] as number;
    }
    return cols;
  }

  commit(bar: Bar): number[] {
    if (bar.t <= this.lastT) throw new Error(`IndicatorBank.commit: t=${bar.t} is not after ${this.lastT}`);
    return this.advance(bar, true);
  }

  amend(bar: Bar): number[] {
    if (bar.t !== this.lastT || this.undo === null) {
      throw new Error(`IndicatorBank.amend: can only amend the last committed bar (${this.lastT})`);
    }
    this.plugins = this.undo.map((p) => p.clone());
    return this.flatten(this.plugins.map((p) => p.next(bar)));
  }

  peek(bar: Bar): number[] {
    return this.flatten(this.plugins.map((p) => p.peek(bar)));
  }

  private advance(bar: Bar, keepUndo: boolean): number[] {
    this.undo = keepUndo ? this.plugins.map((p) => p.clone()) : null;
    this.lastT = bar.t;
    return this.flatten(this.plugins.map((p) => p.next(bar)));
  }

  private flatten(parts: (readonly number[])[]): number[] {
    const out: number[] = [];
    for (const p of parts) out.push(...p);
    return out;
  }
}
