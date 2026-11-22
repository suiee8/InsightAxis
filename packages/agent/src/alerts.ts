import type { Bar } from "@insightaxis/indicators";
import { IndicatorBank } from "@insightaxis/indicators";
import { PatternSuite, type CandleEvent, type ChartPatternEvent, type StructureEvent, type SweepEvent } from "@insightaxis/patterns";
import { EwEngine } from "@insightaxis/ew-engine";
import { analyze } from "./analyze";
import { display } from "./facts";
import type { Instrument } from "./types";

export type AlertKind = "price" | "indicator_cross" | "pattern" | "wave_invalidation" | "verdict_change";

export interface AlertRule {
  id: string;
  kind: AlertKind;
  venue: string;
  symbol: string;
  timeframe: string;
  params: Record<string, unknown>;
  /** Kept between evaluations. The evaluator returns the next one. */
  state: Record<string, unknown>;
}

export interface Fired {
  title: string;
  body: string;
  /** Last price when it fired, if known. */
  price: number | null;
}

export interface AlertCtx {
  instrument: Instrument;
  tfMs: number;
  /** Closed bars, oldest first. */
  bars: readonly Bar[];
  lastPrice: number;
  now: number;
}

export interface Evaluation {
  fired: Fired | null;
  state: Record<string, unknown>;
}

const px = (ctx: AlertCtx, x: number): string => display("price", x, ctx.instrument.precision);
const name = (r: AlertRule): string => `${r.symbol} ${r.venue} ${r.timeframe}`;
const num = (x: unknown, d: number): number => (typeof x === "number" && Number.isFinite(x) ? x : d);

/**
 * Evaluates one rule against closed bars and the last price. Deterministic: the same inputs and state give the
 * same answer. Conditions on bars (indicators, patterns, waves) look only at closed bars, so an alert never fires
 * on a bar that can still change. The first evaluation of a bar-based rule only records a baseline.
 */
export async function evaluateAlert(rule: AlertRule, ctx: AlertCtx): Promise<Evaluation> {
  switch (rule.kind) {
    case "price":
      return price(rule, ctx);
    case "indicator_cross":
      return indicatorCross(rule, ctx);
    case "pattern":
      return pattern(rule, ctx);
    case "wave_invalidation":
      return waveInvalidation(rule, ctx);
    case "verdict_change":
      return verdictChange(rule, ctx);
  }
}

function price(rule: AlertRule, ctx: AlertCtx): Evaluation {
  const level = num(rule.params.level, Number.NaN);
  const above = rule.params.op !== "below";
  const holds = Number.isFinite(level) && (above ? ctx.lastPrice >= level : ctx.lastPrice <= level);
  const prev = rule.state.holds === true;
  const state = { ...rule.state, holds };
  // Fires when the condition becomes true. It re-arms when it turns false again.
  if (holds && !prev) {
    return { fired: { title: `${rule.symbol} ${above ? "reached" : "fell to"} ${px(ctx, level)}`, body: `${name(rule)}: last price ${px(ctx, ctx.lastPrice)}, level ${px(ctx, level)}.`, price: ctx.lastPrice }, state };
  }
  return { fired: null, state };
}

function ema(values: readonly number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = Number.NaN;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] as number;
    if (i < period - 1) out.push(Number.NaN);
    else if (i === period - 1) {
      let s = 0;
      for (let j = 0; j < period; j++) s += values[j] as number;
      prev = s / period;
      out.push(prev);
    } else {
      prev = v * k + prev * (1 - k);
      out.push(prev);
    }
  }
  return out;
}

/** Indices (into bars) at which a series crossed a reference, going `up` or `down`, after bar time `afterT`. */
function crossings(a: readonly number[], b: readonly number[], up: boolean, bars: readonly Bar[], afterT: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < a.length; i++) {
    const [x0, x1, y0, y1] = [a[i - 1] as number, a[i] as number, b[i - 1] as number, b[i] as number];
    if (![x0, x1, y0, y1].every(Number.isFinite)) continue;
    if ((bars[i] as Bar).t <= afterT) continue;
    if (up ? x0 <= y0 && x1 > y1 : x0 >= y0 && x1 < y1) out.push(i);
  }
  return out;
}

function lastT(bars: readonly Bar[]): number {
  return (bars[bars.length - 1] as Bar).t;
}

function indicatorCross(rule: AlertRule, ctx: AlertCtx): Evaluation {
  const bars = ctx.bars;
  const baseline = typeof rule.state.lastT === "number" ? rule.state.lastT : null;
  const state = { ...rule.state, lastT: lastT(bars) };
  if (baseline === null || bars.length < 60) return { fired: null, state: baseline === null ? state : rule.state };
  const ind = String(rule.params.indicator ?? "");
  const up = rule.params.direction === "up" || rule.params.direction === "above";
  let hits: number[] = [];
  let what = "";
  if (ind === "rsi") {
    const period = num(rule.params.period, 14);
    const level = num(rule.params.level, up ? 70 : 30);
    const bank = new IndicatorBank([{ kind: "rsi", period }]);
    const cols = bank.load(bars as Bar[]);
    const k = bank.columns.findIndex((c) => c.output === "value");
    const rsi = Array.from(cols[k] as ArrayLike<number>);
    hits = crossings(rsi, rsi.map(() => level), up, bars, baseline);
    what = `RSI ${period} crossed ${up ? "above" : "below"} ${level}`;
  } else if (ind === "macd") {
    const bank = new IndicatorBank([{ kind: "macd", fast: 12, slow: 26, signal: 9 }]);
    const cols = bank.load(bars as Bar[]);
    const k = bank.columns.findIndex((c) => c.output === "hist");
    const hist = Array.from(cols[k] as ArrayLike<number>);
    hits = crossings(hist, hist.map(() => 0), up, bars, baseline);
    what = `MACD 12 26 9 crossed its signal line ${up ? "upward" : "downward"}`;
  } else if (ind === "ma") {
    const fast = num(rule.params.fast, 9);
    const slow = num(rule.params.slow, 21);
    const closes = bars.map((b) => b.c);
    hits = crossings(ema(closes, fast), ema(closes, slow), up, bars, baseline);
    what = `EMA ${fast} crossed ${up ? "above" : "below"} EMA ${slow}`;
  }
  const i = hits[hits.length - 1];
  if (i === undefined) return { fired: null, state };
  return { fired: { title: `${rule.symbol}: ${what}`, body: `${name(rule)}: ${what} on the bar that closed at ${new Date((bars[i] as Bar).t + ctx.tfMs).toISOString()}.`, price: ctx.lastPrice }, state };
}

type PatternEvent = CandleEvent | ChartPatternEvent | StructureEvent | SweepEvent;

function pattern(rule: AlertRule, ctx: AlertCtx): Evaluation {
  const bars = ctx.bars;
  const baseline = typeof rule.state.lastT === "number" ? rule.state.lastT : null;
  const state = { ...rule.state, lastT: lastT(bars) };
  if (baseline === null) return { fired: null, state };
  const layers = new Set((Array.isArray(rule.params.layers) && rule.params.layers.length ? rule.params.layers : ["candle", "chart", "structure", "sweep"]) as string[]);
  const want = typeof rule.params.dir === "string" ? rule.params.dir : "any";
  const events = new PatternSuite().load(bars as Bar[]).filter((e): e is PatternEvent => layers.has(e.layer) && ["candle", "chart", "structure", "sweep"].includes(e.layer));
  const fresh = events.filter((e) => {
    const t = (bars[e.index] as Bar | undefined)?.t ?? 0;
    if (t <= baseline) return false;
    if ("kind" in e && e.kind === "inside-bar") return false;
    const dir = "dir" in e ? (e.dir === "up" ? "bull" : e.dir === "down" ? "bear" : e.dir) : e.layer === "sweep" ? ((e as SweepEvent).side === "low" ? "bull" : "bear") : "neutral";
    return want === "any" || dir === want;
  });
  const e = fresh[fresh.length - 1];
  if (!e) return { fired: null, state };
  const label = e.layer === "structure" ? `${(e as StructureEvent).kind} ${(e as StructureEvent).dir}` : String((e as { kind: string }).kind).replace(/-/g, " ");
  return { fired: { title: `${rule.symbol}: ${label} (${e.layer})`, body: `${name(rule)}: ${label} confirmed on a closed bar.`, price: ctx.lastPrice }, state };
}

function waveInvalidation(rule: AlertRule, ctx: AlertCtx): Evaluation {
  const degree = (["minor", "intermediate", "major"].includes(String(rule.params.degree)) ? rule.params.degree : "intermediate") as "minor" | "intermediate" | "major";
  const bars = ctx.bars;
  const engine = new EwEngine();
  engine.load(bars as Bar[]);
  const ew = engine.state();
  const best = ew.snapshots[degree]?.candidates.find((c) => !ew.invalidated[c.id]);
  const watching = (rule.state.inv ?? undefined) as { price: number; side: "above" | "below"; t: number; label: string } | undefined;
  const next = best ? { price: best.invalidation.price, side: best.invalidation.side, t: lastT(bars), label: `${best.type} ${best.dir}, waves ${best.waves}` } : undefined;
  if (watching) {
    const broken = bars.find((b) => b.t > watching.t && (watching.side === "above" ? b.c > watching.price : b.c < watching.price));
    if (broken) {
      return {
        fired: { title: `${rule.symbol}: ${degree} wave count invalidated`, body: `${name(rule)}: a close at ${px(ctx, broken.c)} went ${watching.side === "above" ? "above" : "below"} ${px(ctx, watching.price)}, which invalidates the ${degree} count (${watching.label}).`, price: ctx.lastPrice },
        state: { ...rule.state, inv: next ?? null },
      };
    }
  }
  // Keep watching the same level until it is broken; start watching a new count when there was none.
  return { fired: null, state: { ...rule.state, inv: watching ?? next ?? null } };
}

async function verdictChange(rule: AlertRule, ctx: AlertCtx): Promise<Evaluation> {
  const bias = (
    await analyze({ instrument: ctx.instrument, timeframe: rule.timeframe, tfMs: ctx.tfMs, bars: ctx.bars, lastPrice: ctx.lastPrice, now: ctx.now, llm: null })
  ).bias;
  const prev = typeof rule.state.bias === "string" ? rule.state.bias : null;
  const state = { ...rule.state, bias };
  if (prev !== null && prev !== bias) {
    return { fired: { title: `${rule.symbol}: engine verdict changed to ${bias.replace("_", " ")}`, body: `${name(rule)}: the engine-only verdict went from ${prev.replace("_", " ")} to ${bias.replace("_", " ")} (no live order-book sample, no model).`, price: ctx.lastPrice }, state };
  }
  return { fired: null, state };
}
