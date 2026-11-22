import type { Bar } from "@insightaxis/indicators";
import { computeEngines, ID } from "./engines";
import { AGENT_VERSION, FactSink } from "./facts";
import type { Signal, ToolContext, ToolResult } from "./types";

/** The timeframes of the per-timeframe table, highest first. */
export const MTF_ORDER = ["1d", "4h", "1h", "15m"] as const;
export type MtfTimeframe = (typeof MTF_ORDER)[number];

const MS: Record<string, number> = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "2h": 120, "4h": 240, "6h": 360, "12h": 720, "1d": 1440 };

/** Fewer closed bars than this and a row says "not enough data" instead of guessing. */
export const MTF_MIN_BARS = 60;
/** Same threshold as the engine-only verdict: a row leans only past this balance. */
const LEAN = 0.25;
/** Weight a higher timeframe adds to the evidence of the chart timeframe. Lower ones add nothing (they are noise for it). */
const HTF_WEIGHT: Record<MtfTimeframe, number> = { "1d": 1, "4h": 0.75, "1h": 0.5, "15m": 0.25 };

export interface MtfRow {
  timeframe: MtfTimeframe;
  bias: "long" | "short" | "neutral" | "unavailable";
  balance: number | null;
  signals: number;
  /** Fact ids of this row (empty when unavailable). */
  facts: string[];
  reason?: string;
}

/** The engine-only lean of one timeframe: trend, momentum and structure, nothing else. */
export function timeframeLean(bars: readonly Bar[]): { balance: number; count: number; parts: { name: string; dir: 1 | -1 }[] } {
  const c = computeEngines(bars);
  const last = bars[bars.length - 1] as Bar;
  const parts: { name: string; dir: 1 | -1 }[] = [];
  const add = (name: string, dir: number): void => void (dir !== 0 && parts.push({ name, dir: dir > 0 ? 1 : -1 }));
  const hma = c.at(ID.hma, "value");
  const hmaBack = c.at(ID.hma, "value", 3);
  if (Number.isFinite(hma) && Number.isFinite(hmaBack)) add("HMA 21", last.c > hma && hma > hmaBack ? 1 : last.c < hma && hma < hmaBack ? -1 : 0);
  const st = c.at(ID.st, "dir");
  if (Number.isFinite(st)) add("Supertrend 10 3", st);
  const rsi = c.at(ID.rsi, "value");
  if (Number.isFinite(rsi)) add("RSI 14", rsi >= 55 ? 1 : rsi <= 45 ? -1 : 0);
  const hist = c.at(ID.macd, "hist");
  if (Number.isFinite(hist)) add("MACD 12 26 9", hist);
  const pdi = c.at(ID.adx, "plusDi");
  const mdi = c.at(ID.adx, "minusDi");
  const adx = c.at(ID.adx, "adx");
  if (Number.isFinite(adx) && adx >= 20) add("ADX 14", pdi - mdi);
  const trend = c.patterns.trend;
  if (trend) add("structure", trend === "up" ? 1 : -1);
  const bull = parts.filter((p) => p.dir > 0).length;
  const bear = parts.length - bull;
  return { balance: parts.length ? (bull - bear) / parts.length : 0, count: parts.length, parts };
}

/**
 * mtf_confluence: the same compact lean on 1D, 4H, 1H and 15m. Rows of timeframes above the chart timeframe add a
 * signal to the evidence; the chart timeframe and lower ones are shown only (the chart timeframe is already counted
 * by the other tools, lower ones are too noisy to lean on).
 */
export function mtfTool(ctx: ToolContext): { result: ToolResult; rows: MtfRow[] } {
  const s = new FactSink("mtf_confluence", ctx.instrument.precision);
  const signals: Signal[] = [];
  const rows: MtfRow[] = [];
  const given = new Map((ctx.mtf ?? []).map((m) => [m.timeframe, m.bars]));
  const chartMin = MS[ctx.timeframe] ?? 0;
  for (const tf of MTF_ORDER) {
    const bars = tf === ctx.timeframe ? ctx.bars : given.get(tf);
    if (!bars || bars.length < MTF_MIN_BARS) {
      rows.push({ timeframe: tf, bias: "unavailable", balance: null, signals: 0, facts: [], reason: bars ? `only ${bars.length} closed bars` : "not loaded" });
      continue;
    }
    const lean = timeframeLean(bars);
    const bias = lean.balance >= LEAN ? "long" : lean.balance <= -LEAN ? "short" : "neutral";
    const fb = s.add(`mtf.${tf}.bias`, `${tf} lean (trend, momentum, structure)`, bias, "text");
    const fl = s.add(`mtf.${tf}.balance`, `${tf} lean balance (-1 all bearish, 1 all bullish)`, lean.balance, "ratio");
    const fc = s.add(`mtf.${tf}.signals`, `${tf} lean: signals counted`, lean.count, "int");
    rows.push({ timeframe: tf, bias, balance: lean.balance, signals: lean.count, facts: [fb, fl, fc] });
    if ((MS[tf] ?? 0) > chartMin && bias !== "neutral") {
      signals.push({ id: `mtf.${tf}.${bias === "long" ? "up" : "down"}`, dir: bias === "long" ? "bull" : "bear", weight: HTF_WEIGHT[tf], text: `The ${tf} timeframe leans ${bias}`, facts: [fb, fl] });
    }
  }
  return { result: { tool: "mtf_confluence", version: AGENT_VERSION, facts: s.facts, signals, unavailable: [], data: { rows } }, rows };
}
