import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { AGENT_VERSION, engineFingerprint, higherTimeframes, REPLAY_MTF_BARS, replayDecisions, type MtfSource, type ReplayDecision } from "@insightaxis/agent";
import { AnalysisError, internalApi } from "./analysis";
import { parseRequest, timeframeMs, toBars, toInstrument, type CandlesResponse, type Timeframe } from "./analysis-input";
import { serverRevision } from "./revision";
import { internalFetch, authHeaders } from "./token";

export const REPLAY_MAX_BARS = 400;
export const REPLAY_DEFAULT_BARS = 400;
export const PRECOMPUTE_BARS = 400;
const PRE_HOLDOUT_END = Date.UTC(2025, 2, 10);
/** Upper bound on bars fetched for one higher timeframe. */
const REPLAY_MAX_HIGHER = 5000;
const candlesUrl = (req: { venue: string; symbol: string }, tf: string, limit: number, preHoldout: boolean, full = false): string =>
  `${internalApi()}/api/v1/candles?venue=${encodeURIComponent(req.venue)}&symbol=${encodeURIComponent(req.symbol)}&timeframe=${tf}&limit=${limit}${preHoldout ? "&pre_holdout=true" : ""}${full ? "&full_window=true" : ""}`;

export interface ReplayRequest {
  venue: string;
  symbol: string;
  timeframe: Timeframe;
  bars: number;
  fee_bps: number;
  slippage_bps: number;
  /** "own" (default): each higher timeframe's own history. "resampled": rebuilt from the chart bars, kept for comparison. */
  mtf_source: MtfSource;
}

export function parseReplay(raw: unknown): ReplayRequest | string {
  const base = parseRequest(raw);
  if (typeof base === "string") return base;
  const o = raw as Record<string, unknown>;
  const num = (k: string, d: number, lo: number, hi: number): number | string => {
    const v = o[k] ?? d;
    return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : `${k} must be a number from ${lo} to ${hi}.`;
  };
  const bars = num("bars", REPLAY_DEFAULT_BARS, 200, REPLAY_MAX_BARS);
  const fee = num("fee_bps", 10, 0, 500);
  const slip = num("slippage_bps", 2, 0, 500);
  for (const x of [bars, fee, slip]) if (typeof x === "string") return x;
  const src = o.mtf_source ?? "own";
  if (src !== "own" && src !== "resampled") return "mtf_source must be own or resampled.";
  return { ...base, bars: Math.floor(bars as number), fee_bps: fee as number, slippage_bps: slip as number, mtf_source: src };
}

/**
 * Replays the engine-only verdict over the market's history and asks the API to resolve and store the run.
 * No model is called, so nothing a provider could have learned from leaks in, and nothing is spent.
 */
export async function runReplay(
  req: ReplayRequest, f: typeof fetch = fetch, preHoldout = true,
  full?: { progress: (done: number, total: number) => void },
): Promise<unknown> {
  if (preHoldout && (req.venue !== "binance" || !["4h", "1d"].includes(req.timeframe) ||
      req.mtf_source !== "own" || req.fee_bps !== 10 || req.slippage_bps !== 2)) {
    throw new AnalysisError("Select an imported Binance market at 4h or 1d. Replay uses the fixed engine and declared costs.", 422);
  }
  const revision = serverRevision();
  if (!revision) throw new AnalysisError("Replay provenance needs a Git commit. Set IA_CODE_COMMIT to the 40-character source revision.", 503);
  const url = candlesUrl(req, req.timeframe, preHoldout ? PRECOMPUTE_BARS : req.bars, preHoldout, !!full);
  const res = await internalFetch(f, url, { headers: authHeaders(), signal: AbortSignal.timeout(60_000), cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { detail?: string } | null;
    throw new AnalysisError(body?.detail ?? `Market data request failed: HTTP ${res.status}`, res.status === 404 || res.status === 422 ? res.status : 502);
  }
  const body = (await res.json()) as CandlesResponse;
  if (!body.columns || body.stale) throw new AnalysisError("No fresh history for this market.", 503);
  if (preHoldout && !body.receipt_sha256) throw new AnalysisError("Archive receipt manifest missing.", 422);
  const { bars } = toBars(body.columns);
  if (bars.length < 300) throw new AnalysisError(`Only ${bars.length} closed bars; a replay needs at least 300.`, 422);
  const instrument = toInstrument(body, bars[bars.length - 1]?.c ?? 1);
  const tfMs = timeframeMs(req.timeframe);
  if (preHoldout && bars.some((bar) => bar.t + tfMs >= PRE_HOLDOUT_END)) {
    throw new AnalysisError("The market data response crossed the pre-holdout boundary.", 422);
  }
  // Each higher timeframe's own history, enough to cover the whole span plus the window a live verdict would see.
  let higher: { timeframe: string; bars: ReturnType<typeof toBars>["bars"] }[] | undefined;
  const higherInfo: { timeframe: string; bars: number; first: number | null; receipt_sha256?: string }[] = [];
  if (req.mtf_source === "own") {
    higher = [];
    for (const h of higherTimeframes(req.timeframe, tfMs)) {
      const need = Math.min(REPLAY_MAX_HIGHER, Math.ceil((bars.length * tfMs) / h.ms) + REPLAY_MTF_BARS);
      const hr = await internalFetch(f, candlesUrl(req, h.timeframe, need, preHoldout, !!full), { headers: authHeaders(), signal: AbortSignal.timeout(60_000), cache: "no-store" });
      // A venue without this timeframe gives an empty row, as in a live verdict; the engine then sees it as unavailable.
      const hb = hr.ok ? ((await hr.json()) as CandlesResponse) : null;
      const got = hb?.columns && !hb.stale ? toBars(hb.columns).bars : [];
      if (preHoldout && (!hb?.receipt_sha256 || !got.length || got.some((bar) => bar.t + h.ms >= PRE_HOLDOUT_END))) {
        throw new AnalysisError(`Pre-holdout ${h.timeframe} history failed the data-quality gate.`, 422);
      }
      higher.push({ timeframe: h.timeframe, bars: got });
      higherInfo.push({ timeframe: h.timeframe, bars: got.length, first: got[0]?.t ?? null, receipt_sha256: hb?.receipt_sha256 });
    }
  }
  const decisionInput = { instrument, timeframe: req.timeframe, tfMs, bars, ...(higher ? { higher } : {}) };
  const decisionInputHash = createHash("sha256").update(JSON.stringify(decisionInput)).digest("hex");
  const t0 = Date.now();
  const root = process.env.IA_REPLAY_CHECKPOINT_DIR ?? join(process.cwd(), ".next", "cache", "archive-replay");
  const key = createHash("sha256").update(JSON.stringify([req, revision, decisionInputHash, body.receipt_sha256, higherInfo, "dossier-stream-v1"])).digest("hex");
  const checkpointFile = join(root, key + ".json");
  let completed: ReplayDecision[] = [];
  if (full) {
    await mkdir(root, { recursive: true });
    try {
      const checkpoint = JSON.parse(await readFile(checkpointFile, "utf8")) as { storedAt: number; decisions: ReplayDecision[] };
      if (Date.now() - checkpoint.storedAt < 6 * 86_400_000) completed = checkpoint.decisions;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (!Array.isArray(completed) || completed.length > bars.length - 119 ||
        completed.some((d, i) => d.barT !== bars[i + 119]?.t)) {
      throw new AnalysisError("Replay checkpoint does not match this input.", 422);
    }
    full.progress(completed.length, bars.length - 119);
  }
  const rssMib = Number(process.env.IA_REPLAY_RSS_MIB ?? 1250);
  if (full && (!Number.isFinite(rssMib) || rssMib <= 0)) throw new AnalysisError("IA_REPLAY_RSS_MIB must be positive.", 503);
  const maxRss = rssMib * 1024 ** 2;
  const batch: Pick<ReplayDecision, "barT" | "learning">[] = [];
  const flush = async (): Promise<void> => {
    if (!batch.length) return;
    const stage = await internalFetch(f, `${internalApi()}/api/v1/replay/dossiers/${key}`, {
      method: "PUT", headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify(batch), signal: AbortSignal.timeout(30_000),
    });
    if (!stage.ok) throw new AnalysisError(`Replay dossier upload failed: HTTP ${stage.status}`, 502);
    batch.length = 0;
  };
  const decisions = await replayDecisions({
    ...decisionInput,
    completed,
    captureDossiers: true,
    onDossier: full ? async (barT, learning) => {
      batch.push({ barT, learning });
      if (batch.length === 32) await flush();
    } : undefined,
    yieldControl: preHoldout ? async () => {
      if (full && process.memoryUsage.rss() > maxRss) {
        throw new AnalysisError("Replay paused at its RAM limit. The latest checkpoint was kept.", 503);
      }
      await setImmediate();
    } : undefined,
    checkpoint: full && (async (snapshot, total) => {
      await flush();
      const temp = checkpointFile + ".tmp";
      await writeFile(temp, JSON.stringify({ storedAt: Date.now(), decisions: snapshot }), { mode: 0o600 });
      await rename(temp, checkpointFile);
      full.progress(snapshot.length, total);
    }),
  });
  const ms = Date.now() - t0;
  const send = (): Promise<Response> =>
    internalFetch(f, `${internalApi()}/api/v1/replay/runs`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ venue: req.venue, symbol: req.symbol, timeframe: req.timeframe, fee_bps: req.fee_bps, slippage_bps: req.slippage_bps, fingerprint: engineFingerprint(req.mtf_source), agent_version: AGENT_VERSION, decision_input_sha256: decisionInputHash, decision_code_commit: revision, decisions, ...(preHoldout ? { pre_holdout: true, ...(full ? { full_window: true, dossiers_upload_id: key } : {}), archive_receipt_sha256: body.receipt_sha256, higher_receipts: Object.fromEntries(higherInfo.map(h => [h.timeframe, h.receipt_sha256])) } : {}) }),
      signal: AbortSignal.timeout(120_000),
    });
  // The replay blocks the event loop for tens of seconds after the candles request, so fetch's idle timer cannot
  // retire the pooled connection, while the API (uvicorn, 5 s keep-alive) has already closed its end. The POST then
  // reuses the dead socket and fails with "other side closed" before the API reads it (measured: 2,000 bars of
  // BTC/USDT 1h). Retry once on that network error; an HTTP error response is never retried.
  let post: Response;
  try {
    post = await send();
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    post = await send();
  }
  const out = (await post.json()) as Record<string, unknown>;
  if (!post.ok) throw new AnalysisError(typeof out.detail === "string" ? out.detail : `Replay failed: HTTP ${post.status}`, 502);
  if (full) await unlink(checkpointFile).catch(() => undefined);
  return { ...out, bars: bars.length, decide_ms: ms, mtf_source: req.mtf_source, higher: higherInfo };
}
