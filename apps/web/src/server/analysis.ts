import { analyze, type AnalyzeInput, type DerivativesInput, type LlmClient, type LlmRequest, type LlmResult, type Verdict } from "@insightaxis/agent";
import {
  type AnalyzeRequest,
  type CandlesResponse,
  binanceStreamSymbol,
  higherTimeframe,
  isBinanceSpot,
  MACRO_IDS,
  timeframeMs,
  toBars,
  toInstrument,
  toMacro,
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
    throw new AnalysisError(`Market data request failed: ${detail}`, res.status === 404 || res.status === 422 ? res.status : 502);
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
}

/** Loads market data, runs the analysis on the server, saves the verdict, returns it. */
export async function runAnalysis(req: AnalyzeRequest, opts: RunOptions = {}): Promise<Verdict> {
  const f = opts.fetch ?? fetch;
  const main = await getJson<CandlesResponse>(f, candlesPath(req, req.timeframe, 1000));
  if (main.stale) throw new AnalysisError("The market data provider is not answering, so only old stored bars exist. Try again when the feed is back.", 503);
  if (!main.columns) throw new AnalysisError("The API returned no candles.");
  const { bars, forming } = toBars(main.columns);
  const lastPrice = forming ?? bars[bars.length - 1]?.c;
  if (lastPrice === undefined) throw new AnalysisError("No bars for this symbol.", 404);
  const instrument = toInstrument(main, lastPrice);

  const htfTf = higherTimeframe(req.timeframe);
  let htf: AnalyzeInput["htf"];
  if (htfTf) {
    try {
      const h = await getJson<CandlesResponse>(f, candlesPath(req, htfTf, 500));
      if (h.columns && !h.stale) htf = { timeframe: htfTf, bars: toBars(h.columns).bars };
    } catch {
      htf = undefined; // reported as unavailable by the tool
    }
  }

  const fetchers: NonNullable<AnalyzeInput["fetchers"]> = {
    derivatives: async () => {
      if (instrument.assetClass !== "crypto") return null;
      const d = await getJson<DerivativesInput & { available?: boolean }>(f, `/api/v1/derivatives?venue=${encodeURIComponent(req.venue)}&symbol=${encodeURIComponent(req.symbol)}`, 15_000);
      return d.available === false ? null : { funding_rate: d.funding_rate ?? null, open_interest: d.open_interest ?? null, next_funding_time: d.next_funding_time ?? null };
    },
    macro: async () => toMacro(await getJson(f, `/api/v1/quotes?ids=${encodeURIComponent(MACRO_IDS.map((m) => m.quote).join(","))}`, 20_000)),
  };
  if (isBinanceSpot(instrument)) fetchers.book = () => (opts.sample ?? sampleBook)(binanceStreamSymbol(instrument.symbol));

  let toolCalling = false;
  let llm: LlmClient | null = opts.llm === undefined ? apiLlm(f) : opts.llm;
  if (llm) {
    try {
      const st = await getJson<{ configured: number; tools_eligible: number }>(f, "/api/v1/ai/status", 8000);
      if (st.configured === 0) llm = null;
      else toolCalling = st.tools_eligible > 0;
    } catch {
      llm = null;
    }
  }

  const verdict = await analyze({ instrument, timeframe: req.timeframe, tfMs: timeframeMs(req.timeframe), bars, lastPrice, htf, fetchers, ...(opts.now ? { now: opts.now } : {}), llm, toolCalling });
  if (opts.save !== false) {
    try {
      await f(`${internalApi()}/api/v1/verdicts`, { method: "POST", headers: { "content-type": "application/json", ...authHeaders() }, body: JSON.stringify(verdict), signal: AbortSignal.timeout(10_000) });
    } catch {
      /* the verdict is still returned; saving is best effort */
    }
  }
  return verdict;
}
