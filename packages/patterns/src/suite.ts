import { Atr, type Bar } from "@insightaxis/indicators";
import { CandlePatterns, DEFAULT_CANDLES, type CandleParams } from "./candles";
import { ChartPatterns, DEFAULT_CHART, type ChartParams } from "./chartpatterns";
import { MarketStructure } from "./structure";
import { DEFAULT_SWEEPS, LiquiditySweeps, type SweepParams } from "./sweeps";
import { DEFAULT_SWINGS, SwingDetector, type SwingParams } from "./swings";
import type { PatternEvent, Series } from "./types";
import { DEFAULT_ZONES, SupplyDemand, type ZoneParams } from "./zones";

export interface SuiteParams {
  atrPeriod: number;
  swings: SwingParams;
  sweeps: SweepParams;
  zones: ZoneParams;
  candles: CandleParams;
  chart: ChartParams;
}

export const DEFAULT_SUITE: SuiteParams = {
  atrPeriod: 14,
  swings: DEFAULT_SWINGS,
  sweeps: DEFAULT_SWEEPS,
  zones: DEFAULT_ZONES,
  candles: DEFAULT_CANDLES,
  chart: DEFAULT_CHART,
};

/** Version of the engine rules. Anything that cites an event (the Phase 6 tools) also cites this. */
export const PATTERNS_VERSION = "2.0.0";

class Bars implements Series {
  t: number[] = [];
  o: number[] = [];
  h: number[] = [];
  l: number[] = [];
  c: number[] = [];
  v: number[] = [];
  atr: number[] = [];
  get length(): number {
    return this.t.length;
  }
}

/**
 * All structure and pattern engines over one stream of CLOSED bars. Feed bars in order with `next`; each call
 * returns the events that became known at that bar. The forming bar is never fed, so nothing here can change
 * after it is emitted. `load` is the batch form of the same loop, so history and live use one code path.
 */
export class PatternSuite {
  private bars = new Bars();
  private atr: Atr;
  private swings: SwingDetector;
  private structure = new MarketStructure();
  private sweeps: LiquiditySweeps;
  private zones: SupplyDemand;
  private candles: CandlePatterns;
  private chart: ChartPatterns;

  constructor(readonly params: SuiteParams = DEFAULT_SUITE) {
    this.atr = new Atr(params.atrPeriod);
    this.swings = new SwingDetector(params.swings);
    this.sweeps = new LiquiditySweeps(params.sweeps);
    this.zones = new SupplyDemand(params.zones);
    this.candles = new CandlePatterns(params.candles);
    this.chart = new ChartPatterns(params.chart);
  }

  get length(): number {
    return this.bars.length;
  }

  get lastT(): number {
    return this.bars.t[this.bars.length - 1] ?? Number.NEGATIVE_INFINITY;
  }

  get trend(): "up" | "down" | null {
    return this.structure.trend;
  }

  get series(): Series {
    return this.bars;
  }

  next(bar: Bar): PatternEvent[] {
    if (!bar.closed) throw new Error("PatternSuite.next: only closed bars");
    if (bar.t <= this.lastT) throw new Error(`PatternSuite.next: t=${bar.t} is not after ${this.lastT}`);
    const s = this.bars;
    s.t.push(bar.t);
    s.o.push(bar.o);
    s.h.push(bar.h);
    s.l.push(bar.l);
    s.c.push(bar.c);
    s.v.push(bar.v);
    s.atr.push(this.atr.next(bar) ?? Number.NaN);
    const swings = this.swings.next(s);
    const out: PatternEvent[] = [];
    for (const sw of swings) {
      out.push({ id: `swing:${sw.kind}:${sw.t}`, layer: "swing", kind: "swing", swing: sw, index: s.length - 1, t: s.t[s.length - 1] as number });
    }
    out.push(...this.structure.next(s, swings));
    out.push(...this.sweeps.next(s, swings));
    out.push(...this.zones.next(s));
    out.push(...this.candles.next(s));
    out.push(...this.chart.next(s, swings));
    return out;
  }

  /** Batch over closed bars (a trailing forming bar, if any, is skipped). */
  load(bars: readonly Bar[]): PatternEvent[] {
    const out: PatternEvent[] = [];
    for (const b of bars) if (b.closed) out.push(...this.next(b));
    return out;
  }
}
