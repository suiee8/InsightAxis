import { Atr, IndicatorBank, type Bar, type IndicatorSpec } from "@insightaxis/indicators";
import { EW_VERSION, EwEngine, type EwState } from "@insightaxis/ew-engine";
import { PATTERNS_VERSION, PatternBook, PatternSuite } from "@insightaxis/patterns";

export const SPECS: IndicatorSpec[] = [
  { kind: "hma", period: 21 },
  { kind: "rsi", period: 14 },
  { kind: "macd", fast: 12, slow: 26, signal: 9 },
  { kind: "adx", period: 14 },
  { kind: "supertrend", period: 10, mult: 3 },
  { kind: "bollinger", period: 20, mult: 2, squeezeLookback: 120 },
  { kind: "vwap", mode: "session" },
  { kind: "vdelta" },
  { kind: "cvd" },
];

/** Names that may appear in a verdict although they contain numbers. */
export const INDICATOR_LABELS = ["HMA 21", "RSI 14", "MACD 12 26 9", "ADX 14", "Supertrend 10 3", "Bollinger 20 2", "ATR 14", "VWAP"];

export interface Computed {
  n: number;
  /** Value of an indicator output `back` closed bars before the newest (NaN when unknown). */
  at(id: string, output: string, back?: number): number;
  atr: number[];
  book: PatternBook;
  patterns: PatternSuite;
  ew: EwState;
  ewEngine: EwEngine;
  versions: { indicators: string; patterns: string; ewEngine: string };
}

/** The indicator package has no version constant; the workspace package version stands for it. */
export const INDICATORS_VERSION = "0.1.0";

/** Runs every engine over the closed bars once. All tools read from this. */
export function computeEngines(bars: readonly Bar[]): Computed {
  const bank = new IndicatorBank(SPECS);
  const cols = bank.load(bars as Bar[]);
  const index = new Map(bank.columns.map((c, i) => [`${c.indicator}.${c.output}`, i]));
  const atrCalc = new Atr(14);
  const atr = bars.map((b) => atrCalc.next(b) ?? Number.NaN);
  const patterns = new PatternSuite();
  const book = new PatternBook();
  book.add(patterns.load(bars as Bar[]));
  const ewEngine = new EwEngine();
  ewEngine.load(bars as Bar[]);
  const n = bars.length;
  return {
    n,
    atr,
    book,
    patterns,
    ew: ewEngine.state(),
    ewEngine,
    versions: { indicators: INDICATORS_VERSION, patterns: PATTERNS_VERSION, ewEngine: EW_VERSION },
    at(id, output, back = 0) {
      const k = index.get(`${id}.${output}`);
      if (k === undefined) return Number.NaN;
      const col = cols[k];
      const i = n - 1 - back;
      return col && i >= 0 ? (col[i] as number) : Number.NaN;
    },
  };
}

/** Column id of an indicator spec, e.g. "hma:21". */
export const ID = {
  hma: "hma:21",
  rsi: "rsi:14",
  macd: "macd:12:26:9",
  adx: "adx:14",
  st: "supertrend:10:3",
  bb: "bollinger:20:2",
  vwap: "vwap:session",
  vdelta: "vdelta",
  cvd: "cvd",
} as const;
