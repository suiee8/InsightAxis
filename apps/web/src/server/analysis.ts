import { createHash } from "node:crypto";
import { activeMarket } from "@/lib/markets";
import type { EdgeStatus } from "@/components/EdgeStatus";
import type { Bar } from "@insightaxis/indicators";
import { analyze, engineFingerprint, MTF_ORDER, type AnalyzeInput, type DerivativesInput, type LlmClient, type LlmRequest, type LlmResult, type Verdict } from "@insightaxis/agent";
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
import { authHeaders } from "./token";

/** Where the Next server reaches the API. Inside Docker this is the service name, not the browser's URL. */
export const internalApi = (): string => process.env.IA_INTERNAL_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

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
  const res = await f(`${internalApi()}${path}`, { headers: authHeaders(), signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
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
        const res = await f(`${internalApi()}/api/v1/ai/complete`, {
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
}

// The live analyst uses inputs that the ordinary closed-bar replay does not have.
const LIVE_ENGINE_FINGERPRINT = createHash("sha256")
  .update(`insightaxis/live-analyst/v2:${engineFingerprint()}`)
  .digest("hex")
  .slice(0, 16);

export type LiveVerdict = Verdict & { edgeStatus: EdgeStatus };

/** Loads market data, runs the analysis on the server, saves the verdict, returns it. */
export async function runAnalysis(req: AnalyzeRequest, opts: RunOptions = {}): Promise<LiveVerdict> {
  if (!activeMarket(req.venue, req.symbol)) throw new AnalysisError("Market not supported.", 404);
  const f = opts.fetch ?? fetch;
  const paper = Boolean(opts.paperVerdictId);
  const scope = paper ? "&paper_live=true" : "";
  const main = await getJson<CandlesResponse>(f, candlesPath(req, req.timeframe, 1000) + scope);
  if (/demo|fixture/i.test(main.source ?? "")) throw new AnalysisError("Demo or fixture candles are unavailable for analysis.", 503);
  if (main.verdict_block) throw new AnalysisError(main.verdict_block, 503);
  if (main.stale) throw new AnalysisError("The market data provider is not answering, so only old stored bars exist. Try again when the feed is back.", 503);
  if (!main.columns) throw new AnalysisError("The API returned no candles.");
  const { bars } = toBars(main.columns);
  const lastPrice = bars[bars.length - 1]?.c;
  if (lastPrice === undefined) throw new AnalysisError("No bars for this symbol.", 404);
  const instrument = toInstrument(main, lastPrice);

  // Per-timeframe table (mtf_confluence): 1d, 4h, 1h, 15m. The chart timeframe reuses its own bars. A timeframe the venue
  // does not have (Yahoo has no 4h) or that fails to load becomes an "unavailable" row, never a guess.
  const mtf = (
    await Promise.all(
      MTF_ORDER.filter((tf) => tf !== req.timeframe).map(async (tf) => {
        try {
          const r = await getJson<CandlesResponse>(f, candlesPath(req, tf, 300) + scope, 20_000);
          if (r.verdict_block || r.stale) throw new AnalysisError(r.verdict_block ?? `${tf} feed is stale.`, 503);
          if (/demo|fixture/i.test(r.source ?? "")) return null;
          return r.columns ? { timeframe: tf as string, bars: toBars(r.columns).bars } : null;
        } catch (e) {
          if (paper || (e instanceof AnalysisError && e.status === 503)) throw e;
          return null;
        }
      }),
    )
  ).filter((x): x is { timeframe: string; bars: Bar[] } => x !== null);
  // The ledger's gate for "Strong". If it cannot be read, nothing is labelled Strong.
  let strongGate: { open: boolean; reason: string } | null = null;
  try {
    const cal = await getJson<{ fingerprint?: string; strong_gate?: { open: boolean; reason: string } }>(
      f, `/api/v1/ledger/calibration?fingerprint=${LIVE_ENGINE_FINGERPRINT}`, 8000);
    if (cal.fingerprint === LIVE_ENGINE_FINGERPRINT && cal.strong_gate) strongGate = { open: Boolean(cal.strong_gate.open), reason: String(cal.strong_gate.reason) };
  } catch {
    strongGate = null;
  }  const fetchers: NonNullable<AnalyzeInput["fetchers"]> = {
    derivatives: async () => {
      if (instrument.marketType !== "perp") return null;
      const d = await getJson<DerivativesInput & { available?: boolean }>(f, `/api/v1/derivatives?venue=${encodeURIComponent(req.venue)}&symbol=${encodeURIComponent(req.symbol)}`, 15_000);
      return d.available === false ? null : { funding_rate: d.funding_rate ?? null, open_interest: d.open_interest ?? null, next_funding_time: d.next_funding_time ?? null };
    },
  };
  if (isBinanceSpot(instrument)) fetchers.book = () => (opts.sample ?? sampleBook)(binanceStreamSymbol(instrument.symbol));

  let toolCalling = false;
  let llm: LlmClient | null = paper ? null : opts.llm === undefined ? apiLlm(f) : opts.llm;
  if (llm) {
    try {
      const st = await getJson<{ configured: number; tools_eligible: number }>(f, "/api/v1/ai/status", 8000);
      if (st.configured === 0) llm = null;
      else toolCalling = st.tools_eligible > 0;
    } catch {
      llm = null;
    }
  }

  const verdict = await analyze({ instrument, timeframe: req.timeframe, tfMs: timeframeMs(req.timeframe), bars, lastPrice, mtf, strongGate, fetchers, ...(opts.now ? { now: opts.now } : {}), llm, toolCalling });
  // Replayed history of this market and setup, for the card. Never part of the packet a model sees.
  if (!paper) try {
    const q = new URLSearchParams({ venue: req.venue, symbol: req.symbol, timeframe: req.timeframe, setup: verdict.setup, score: String(verdict.confidenceScore) });
    const st = await getJson<Record<string, unknown>>(f, `/api/v1/evidence/stats/replay-breakdown?${q}`, 8000);
    verdict.replayStats = { ...st, engineMatches: st.available ? st.fingerprint === engineFingerprint() : null };
  } catch {
    verdict.replayStats = { available: false, reason: "replay statistics could not be read" };
  }
  let edgeStatus: EdgeStatus = "Unvalidated";
  if (opts.paperVerdictId) verdict.id = opts.paperVerdictId;
  if (opts.save !== false) {
    try {
      const saved = await f(`${internalApi()}/api/v1/verdicts`, { method: "POST", headers: { "content-type": "application/json", ...authHeaders() }, body: JSON.stringify({ ...verdict, engineFingerprint: LIVE_ENGINE_FINGERPRINT, paperReferenceFingerprint: engineFingerprint() }), signal: AbortSignal.timeout(10_000) });
      if (saved.ok) {
        const receipt = (await saved.json()) as { edgeStatus?: unknown };
        if (receipt.edgeStatus === "Validated in replay" || receipt.edgeStatus === "Validated in forward paper test") edgeStatus = receipt.edgeStatus;
      } else if (paper) {
        throw new AnalysisError(`Could not save paper verdict: HTTP ${saved.status}`);
      }
    } catch (error) {
      if (paper) throw error;
      /* the verdict is still returned; saving is best effort */
    }
  }
  return { ...verdict, edgeStatus };
}
