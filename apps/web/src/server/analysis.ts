import { createHash } from "node:crypto";
import { ACTIVE_MARKETS, activeMarket } from "@/lib/markets";
import type { EdgeStatus } from "@/components/EdgeStatus";
import type { Bar } from "@insightaxis/indicators";
import { analyze, captureAnalysis, engineFingerprint, MIN_BARS, MTF_ORDER, type AnalysisSnapshot, type AnalyzeInput, type DerivativesInput, type ForwardReview, type LlmClient, type LlmRequest, type LlmResult, type Verdict } from "@insightaxis/agent";
import {
  type AnalyzeRequest,
  type CandlesResponse,
  binanceStreamSymbol,
  isBinanceSpot,
  timeframeMs,
  toBars,
  toInstrument,
} from "./analysis-input";
import { sampleBook } from "./book-sampler";
import { internalFetch, authHeaders } from "./token";
import { capture } from "./adaptive-capture";
import { analysisLevels } from "./analysis-levels";

/** Where the Next server reaches the API. Inside Docker this is the service name, not the browser's URL. */
export const internalApi = (): string => process.env.IA_INTERNAL_API_URL ?? "http://localhost:8000";

export class AnalysisError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

async function getJson<T>(f: Fetch, path: string, timeoutMs = 25_000): Promise<T> {
  const res = await internalFetch(f, `${internalApi()}${path}`, { headers: authHeaders(), signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (res.status === 401) throw new AnalysisError("The web server has no valid access token for the API. See IA_API_TOKEN in .env.example.", 502);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { detail?: unknown };
      if (typeof j.detail === "string") detail = j.detail;
    } catch {
      /* keep the status */
    }
    throw new AnalysisError(`Market data request failed: ${detail}`, [404, 422, 503].includes(res.status) ? res.status : 502);
  }
  return (await res.json()) as T;
}

const candlesPath = (r: AnalyzeRequest, tf: string, limit: number): string =>
  `/api/v1/candles?venue=${encodeURIComponent(r.venue)}&symbol=${encodeURIComponent(r.symbol)}&timeframe=${tf}&limit=${limit}`;

/** The agent's model client: one HTTP call to the API, which owns the keys and the fallback chain. */
export function apiLlm(f: Fetch = fetch): LlmClient {
  return {
    async complete(req: LlmRequest): Promise<LlmResult> {
      try {
        const res = await internalFetch(f, `${internalApi()}/api/v1/ai/complete`, {
          method: "POST",
          headers: { "content-type": "application/json", ...authHeaders() },
          body: JSON.stringify(req),
          signal: AbortSignal.timeout(5 * 60_000),
        });
        const j = (await res.json()) as LlmResult;
        if (!res.ok) return { ok: false, code: "api_error", error: `HTTP ${res.status}`, attempts: [] };
        return j;
      } catch (e) {
        return { ok: false, code: "api_unreachable", error: (e as Error).name, attempts: [] };
      }
    },
  };
}

export interface RunOptions {
  fetch?: Fetch;
  llm?: LlmClient | null;
  now?: number;
  sample?: typeof sampleBook;
  save?: boolean;
  paperVerdictId?: string;
  shadow?: (verdict: Verdict, snapshot: AnalysisSnapshot) => Promise<void>;
  research?: (verdict: Verdict, snapshot: AnalysisSnapshot, bars: readonly Bar[]) => Promise<void>;
  researchCoverage?: (bars: readonly Bar[]) => void;
}

// The live analyst uses inputs that the ordinary closed-bar replay does not have.
export const LIVE_ENGINE_FINGERPRINT = createHash("sha256")
  .update(`insightaxis/live-analyst/v3:${engineFingerprint()}`)
  .digest("hex")
  .slice(0, 16);

export type LiveVerdict = Verdict & { edgeStatus: EdgeStatus; recorded: boolean; forwardReview: ForwardReview | null };

function checkedBars(response: CandlesResponse, req: AnalyzeRequest): Bar[] {
  if (response.instrument?.venue !== req.venue || response.instrument.symbol !== req.symbol) {
    throw new AnalysisError("The candle service returned a different market.");
  }
  if (!response.columns) throw new AnalysisError("The API returned no candles.");
  try {
    return toBars(response.columns, true).bars;
  } catch {
    throw new AnalysisError("The candle service returned invalid price history.", 503);
  }
}

export async function checkedMarketBars(req: AnalyzeRequest) {
  const data = await getJson<CandlesResponse>(fetch, candlesPath(req, req.timeframe, 500));
  if (data.stale || data.delayed || data.instrument?.delayed || data.verdict_block || /demo|fixture/i.test(data.source ?? "")) {
    throw new AnalysisError("Current closed candles are unavailable.", 503);
  }
  return checkedBars(data, req);
}

export async function researchPeerReturn(req: AnalyzeRequest, close: number, f: Fetch): Promise<number | null> {
  try {
    const response = await getJson<CandlesResponse>(f, candlesPath(req, req.timeframe, 300) +
      "&paper_live=true&paper_research=true", 5000);
    if (response.stale || response.verdict_block || /demo|fixture/i.test(response.source ?? "")) return null;
    const bars = checkedBars(response, req);
    const last = bars.at(-1);
    const first = bars.at(-20);
    return first && last && last.t + timeframeMs(req.timeframe) === close ? Math.log(last.c / first.c) : null;
  } catch {
    return null;
  }
}

/** Loads market data, runs the analysis on the server, saves the verdict, returns it. */
export async function runAnalysis(req: AnalyzeRequest, opts: RunOptions = {}): Promise<LiveVerdict> {
  const market = activeMarket(req.venue, req.symbol);
  if (!market) throw new AnalysisError("Market not supported.", 404);
  const f = opts.fetch ?? fetch;
  const paper = Boolean(opts.paperVerdictId || opts.shadow || opts.research);
  // Overlap the live depth window with HTTP reads. Keep study capture timing unchanged.
  const book = !paper && market.venue === "binance" && market.marketType === "spot" && (!opts.fetch || opts.sample)
    ? (opts.sample ?? sampleBook)(binanceStreamSymbol(req.symbol)).catch(() => null)
    : null;
  const scope = opts.research ? "&paper_live=true&paper_research=true" : paper ? "&paper_live=true" : "";
  const main = await getJson<CandlesResponse>(f, candlesPath(req, req.timeframe, 1000) + scope).catch(error => {
    if (error instanceof AnalysisError) throw error;
    throw new AnalysisError("The candle service did not respond. Try the analysis again.", 503);
  });
  if (/demo|fixture/i.test(main.source ?? "")) throw new AnalysisError("Demo or fixture candles are unavailable for analysis.", 503);
  if (main.verdict_block) throw new AnalysisError(main.verdict_block, 503);
  if (main.stale) throw new AnalysisError("The market data provider is not answering, so only old stored bars exist. Try again when the feed is back.", 503);
  const bars = checkedBars(main, req);
  opts.researchCoverage?.(bars);
  const lastPrice = bars[bars.length - 1]?.c;
  if (lastPrice === undefined) throw new AnalysisError("No bars for this symbol.", 404);
  if (bars.length < MIN_BARS) {
    throw new AnalysisError(`Analysis needs ${MIN_BARS} closed candles. This market supplied ${bars.length}.`, 503);
  }
  const instrument = toInstrument(main, lastPrice);

  // The chart timeframe reuses its own bars. A missing secondary interval becomes an unavailable row.
  const timeframeReads = Promise.all(MTF_ORDER.filter(tf => tf !== req.timeframe).map(async tf => {
    try {
      const response = await getJson<CandlesResponse>(f, candlesPath(req, tf, 300) + scope, 20_000);
      if (response.verdict_block || response.stale) throw new AnalysisError(response.verdict_block ?? `${tf} feed is stale.`, 503);
      if (/demo|fixture/i.test(response.source ?? "")) return null;
      return response.columns ? { timeframe: tf, bars: checkedBars(response, req) } : null;
    } catch (error) {
      if (opts.research) return null;
      if (paper || (error instanceof AnalysisError && error.status === 503)) throw error;
      return null;
    }
  }));
  const calibration = getJson<{ fingerprint?: string; strong_gate?: { open: boolean; reason: string } }>(
    f, `/api/v1/ledger/calibration?fingerprint=${LIVE_ENGINE_FINGERPRINT}`, 8000).catch(() => null);
  const candidateLlm = paper ? null : opts.llm === undefined ? apiLlm(f) : opts.llm;
  const providerStatus = candidateLlm ?
    getJson<{ configured: number; tools_eligible: number }>(f, "/api/v1/ai/status", 8000).catch(() => null) : null;
  const [timeframes, cal, providers] = await Promise.all([timeframeReads, calibration, providerStatus]);
  const mtf = timeframes.filter(row => row !== null);
  const strongGate = cal?.fingerprint === LIVE_ENGINE_FINGERPRINT && cal.strong_gate ?
    { open: cal.strong_gate.open === true, reason: String(cal.strong_gate.reason) } : null;
  const llm = providers && providers.configured > 0 ? candidateLlm : null;
  const toolCalling = Boolean(llm && providers && providers.tools_eligible > 0);
  const fetchers: NonNullable<AnalyzeInput["fetchers"]> = {
    derivatives: async () => {
      if (instrument.marketType !== "perp") return null;
      const d = await getJson<DerivativesInput & { available?: boolean }>(f, `/api/v1/derivatives?venue=${encodeURIComponent(req.venue)}&symbol=${encodeURIComponent(req.symbol)}`, 15_000);
      return d.available === false ? null : { funding_rate: d.funding_rate ?? null, open_interest: d.open_interest ?? null, next_funding_time: d.next_funding_time ?? null };
    },
  };
  if (isBinanceSpot(instrument)) fetchers.book = () => book ?? (opts.sample ?? sampleBook)(binanceStreamSymbol(instrument.symbol));

  let analysisSnapshot: AnalysisSnapshot | undefined;
  const verdict = await analyze({ instrument, timeframe: req.timeframe, tfMs: timeframeMs(req.timeframe), bars, lastPrice, mtf, strongGate, requireHigherTimeframeForHighConfidence: true, fetchers, ...(opts.now ? { now: opts.now } : {}), llm, toolCalling }, (packet, prepared) => {
    if (opts.save !== false || opts.shadow || opts.research) analysisSnapshot = captureAnalysis(packet, prepared.atr,
      { timeframe: req.timeframe, bars }, prepared.ctx.mtf ?? [], Boolean(opts.shadow || opts.research));
  });
  if (opts.shadow && analysisSnapshot) await opts.shadow(verdict, analysisSnapshot);
  if (opts.research && analysisSnapshot) await opts.research(verdict, analysisSnapshot, bars);
  // Replayed history of this market and setup, for the card. Never part of the packet a model sees.
  if (!paper) try {
    const q = new URLSearchParams({ venue: req.venue, symbol: req.symbol, timeframe: req.timeframe, setup: verdict.setup, score: String(verdict.confidenceScore) });
    const st = await getJson<Record<string, unknown>>(f, `/api/v1/evidence/stats/replay-breakdown?${q}`, 8000);
    verdict.replayStats = { ...st, engineMatches: st.available ? st.fingerprint === engineFingerprint() : null };
  } catch {
    verdict.replayStats = { available: false, reason: "replay statistics could not be read" };
  }
  let edgeStatus: EdgeStatus = "Unvalidated";
  let recorded = false;
  let forwardReview: ForwardReview | null = null;
  if (opts.paperVerdictId) verdict.id = opts.paperVerdictId;
  if (opts.save !== false) {
    const adaptiveCapture = !paper && ACTIVE_MARKETS.includes(market) && analysisSnapshot && ["15m", "1h", "4h", "1d"].includes(req.timeframe)
      ? capture({ ...req, close_at: verdict.asOf + timeframeMs(req.timeframe) }, verdict, analysisSnapshot, bars, null, Date.now()) : undefined;
    try {
      const saved = await internalFetch(f, `${internalApi()}/api/v1/verdicts`, { method: "POST", headers: { "content-type": "application/json", ...authHeaders() }, body: JSON.stringify({ ...verdict, analysisSnapshot, adaptiveCapture, captureStream: paper ? "paper" : "live", engineFingerprint: LIVE_ENGINE_FINGERPRINT, paperReferenceFingerprint: engineFingerprint() }), signal: AbortSignal.timeout(10_000) });
      if (saved.ok) {
        const receipt = (await saved.json()) as { adaptivePatch?: Partial<Verdict>; edgeStatus?: unknown; forwardReview?: ForwardReview | null };
        if (!paper && receipt.adaptivePatch) Object.assign(verdict, receipt.adaptivePatch);
        recorded = true;
        forwardReview = receipt.forwardReview ?? null;
        if (receipt.edgeStatus === "Validated in replay" || receipt.edgeStatus === "Validated in forward paper test") edgeStatus = receipt.edgeStatus;
      } else if (paper) {
        throw new AnalysisError(`Could not save paper verdict: HTTP ${saved.status}`);
      }
    } catch (error) {
      if (paper) throw error;
    }
    if (adaptiveCapture?.champion && !recorded) throw new AnalysisError("Cannot record this recommendation. Retry when storage is available.", 503);
  }
  const overlay = paper ? verdict.overlay : [...analysisLevels(bars, verdict, timeframeMs(req.timeframe)), ...verdict.overlay];
  return { ...verdict, overlay, edgeStatus, recorded, forwardReview };
}
