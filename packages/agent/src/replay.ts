import { createHash } from "node:crypto";
import type { Bar } from "@insightaxis/indicators";
import { PATTERNS_VERSION } from "@insightaxis/patterns";
import { captureAnalysis, type AnalysisSnapshot } from "./analysisSnapshot";
import { analyze, MIN_BARS } from "./analyze";
import { SPECS } from "./engines";
import { LEAN } from "./engineVerdict";
import { AGENT_VERSION } from "./facts";
import { MTF_MIN_BARS, MTF_ORDER } from "./mtf";
import { ENTRY_ZONE_ATR, FALLBACK_STOP_ATR, MAX_STOP_ATR, MIN_RR1, MIN_STOP_ATR, STOP_BUFFER_ATR } from "./plans";
import type { Instrument, Verdict } from "./types";

/**
 * Replay of the engine-only verdict over history. A decision at bar k sees only bars up to and including k (and higher
 * timeframes rebuilt from them, complete buckets only). It never calls a model. Outcomes are resolved by the API with
 * the same rules as the live ledger, so there is one implementation of "how a plan ended".
 */

/** Bars a live verdict analyses (the API's default candle request). Replay uses the same window. */
export const REPLAY_WINDOW = 1000;
/** Higher-timeframe bars per row, as the live per-timeframe request. */
export const REPLAY_MTF_BARS = 300;

const MIN_PER_TF: Record<string, number> = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "2h": 120, "4h": 240, "6h": 360, "12h": 720, "1d": 1440 };

/**
 * Every constant that decides a verdict. Recorded with each replay run as a fingerprint: a run is only comparable with
 * another run of the same fingerprint. Nothing here is fitted to replay results; they are the shipped defaults.
 */
export const ENGINE_PARAMS = {
  agent: AGENT_VERSION,
  indicators: SPECS,
  patterns: PATTERNS_VERSION,
  lean: LEAN,
  plan: { minStopAtr: MIN_STOP_ATR, minRr1: MIN_RR1, fallbackStopAtr: FALLBACK_STOP_ATR, stopBufferAtr: STOP_BUFFER_ATR, maxStopAtr: MAX_STOP_ATR, entryZoneAtr: ENTRY_ZONE_ATR },
  window: REPLAY_WINDOW,
  mtf: { order: MTF_ORDER, bars: REPLAY_MTF_BARS, minBars: MTF_MIN_BARS },
  minBars: MIN_BARS,
} as const;

/**
 * Where a replay's higher-timeframe bars come from. "own": each higher timeframe's own history, fetched from the venue
 * (like a live verdict). "resampled": rebuilt from the chart bars, which leaves 4H and 1D short of the 60 bars they
 * need for most of a 2,000-bar replay. It is part of the fingerprint because it changes what the engine sees.
 */
export type MtfSource = "own" | "resampled";
export function engineFingerprint(source: MtfSource = "own"): string {
  return createHash("sha256").update(JSON.stringify({ ...ENGINE_PARAMS, mtfSource: source })).digest("hex").slice(0, 16);
}

/**
 * Higher-timeframe bars built from lower ones. Only complete buckets are returned: a bucket must end at or before the
 * close of the last input bar and must not start before the first input bar.
 */
export function resample(bars: readonly Bar[], fromMs: number, toMs: number): Bar[] {
  if (toMs <= fromMs || toMs % fromMs !== 0 || bars.length === 0) return [];
  const out: Bar[] = [];
  const size = toMs / fromMs;
  let cur: Bar | null = null;
  let count = 0;
  for (const b of bars) {
    const start = Math.floor(b.t / toMs) * toMs;
    if (b.closed === false) {
      cur = null;
      continue;
    }
    if (b.t === start) {
      cur = { t: start, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, closed: true, ...(b.bv !== undefined ? { bv: b.bv } : {}) };
      count = 1;
    } else if (cur && b.t === cur.t + count * fromMs) {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v += b.v;
      // The bucket has a taker split only if every bar in it has one.
      if (cur.bv !== undefined && b.bv !== undefined) cur.bv += b.bv;
      else delete cur.bv;
      if (++count === size) {
        out.push(cur);
        cur = null;
      }
    } else {
      cur = null;
    }
  }
  return out;
}

export interface ReplayDecision {
  /** Open time of the decision bar. */
  barT: number;
  /** When the verdict "was made": the close of the decision bar. Resolution starts with the next bar. */
  createdAt: number;
  bias: string;
  confidence: string;
  confidenceScore: number;
  setup: string;
  pattern: string;
  waveType: string;
  plan: { side: "long" | "short"; entry: number; stop: number; target1: number; rr1: number; invalidation: number | null } | null;
  learning?: { snapshot: AnalysisSnapshot; timeframes: Verdict["timeframes"]; packetHash: string; targets: number[] };
}

export interface ReplayInput {
  instrument: Instrument;
  timeframe: string;
  tfMs: number;
  /** Closed bars, oldest first. */
  bars: readonly Bar[];
  /**
   * Each higher timeframe's own closed bars, oldest first. When given, they replace the bars rebuilt from the chart
   * bars. A decision only uses buckets that ended at or before its close.
   */
  higher?: { timeframe: string; bars: readonly Bar[] }[];
  /** Decide every `step` bars (1 = every bar). */
  step?: number;
  /** Resume at the first uncommitted decision using the same complete input window. */
  completed?: readonly ReplayDecision[];
  captureDossiers?: boolean;
  onDossier?: (barT: number, dossier: NonNullable<ReplayDecision["learning"]>) => void | Promise<void>;
  checkpoint?: (decisions: readonly ReplayDecision[], total: number) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
  /** Optional scheduling yield for background jobs. It cannot change inputs or decisions. */
  yieldControl?: () => Promise<void>;
}

/** The per-timeframe table rows that add evidence for this chart timeframe: higher, and a whole multiple of its bar. */
export function higherTimeframes(timeframe: string, tfMs: number): { timeframe: string; ms: number }[] {
  const chartMin = MIN_PER_TF[timeframe] ?? 0;
  return MTF_ORDER.filter((tf) => (MIN_PER_TF[tf] ?? 0) > chartMin && ((MIN_PER_TF[tf] ?? 0) * 60_000) % tfMs === 0).map((tf) => ({ timeframe: tf as string, ms: (MIN_PER_TF[tf] ?? 0) * 60_000 }));
}

/** Runs the engine-only verdict at each decision bar. Pure: the same bars always give the same decisions. */
export async function replayDecisions(input: ReplayInput): Promise<ReplayDecision[]> {
  const { bars, tfMs, timeframe } = input;
  const step = Math.max(1, Math.floor(input.step ?? 1));
  // Higher timeframes, prepared once. Complete buckets only, so slicing them by end time is the same as rebuilding.
  const own = input.higher ? new Map(input.higher.map((h) => [h.timeframe, h.bars])) : null;
  const higher = higherTimeframes(timeframe, tfMs).map(({ timeframe: tf, ms }) => {
    return { timeframe: tf, ms, bars: own ? (own.get(tf) ?? []) : resample(bars, tfMs, ms), end: 0 };
  });
  const out: ReplayDecision[] = [...(input.completed ?? [])];
  const startK = MIN_BARS - 1;
  const total = Math.max(0, Math.ceil((bars.length - startK) / step));
  let done = out.length;
  for (let k = startK + done * step; k < bars.length; k += step) {
    const bar = bars[k] as Bar;
    const close = bar.t + tfMs;
    const prefix = bars.slice(Math.max(0, k - REPLAY_WINDOW + 1), k + 1);
    const mtf = higher.map((h) => {
      // Buckets whose end is at or before this close: all of their bars are at or before bar k.
      while (h.end < h.bars.length && (h.bars[h.end] as Bar).t + h.ms <= close) h.end++;
      return { timeframe: h.timeframe, bars: h.bars.slice(Math.max(0, h.end - REPLAY_MTF_BARS), h.end) };
    });
    let snapshot: AnalysisSnapshot | undefined;
    const v = await analyze({ instrument: input.instrument, timeframe, tfMs, bars: prefix, lastPrice: bar.c, mtf, now: close, llm: null, strongGate: null }, input.captureDossiers ? (packet, prepared) => {
      snapshot = captureAnalysis(packet, prepared.atr, { timeframe, bars: prefix }, prepared.ctx.mtf ?? [], true);
    } : undefined);
    const learning = snapshot ? { snapshot, timeframes: v.timeframes, packetHash: v.packetHash, targets: v.plan?.targets ?? [] } : undefined;
    if (learning && input.onDossier) await input.onDossier(bar.t, learning);
    out.push({
      barT: bar.t,
      createdAt: close,
      bias: v.bias,
      confidence: v.confidence,
      confidenceScore: v.confidenceScore,
      setup: v.setup,
      pattern: v.pattern,
      waveType: v.waveType,
      plan: v.plan ? { side: v.plan.side, entry: v.plan.entry, stop: v.plan.stop, target1: v.plan.targets[0] as number, rr1: v.plan.rr[0] as number, invalidation: v.plan.invalidation } : null,
      ...(learning && !input.onDossier && { learning }),
    });
    done++;
    if (input.checkpoint && (done % 128 === 0 || done === total)) await input.checkpoint(out, total);
    if (input.yieldControl && done % 8 === 0) await input.yieldControl();
    if (input.onProgress && done % 100 === 0) input.onProgress(done, total);
  }
  return out;
}
