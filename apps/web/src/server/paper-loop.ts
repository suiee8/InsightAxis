import { createHash } from "node:crypto";
import { internalApi, LIVE_ENGINE_FINGERPRINT, runAnalysis } from "./analysis";
import { timeframeMs, type AnalyzeRequest } from "./analysis-input";
import { internalFetch, authHeaders } from "./token";

type PaperClaim = AnalyzeRequest & { lease_id: string; bar: number };

async function post(f: typeof fetch, action: string, body: object): Promise<Response> {
  const response = await internalFetch(f, `${internalApi()}/api/v1/evidence/paper/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Paper observer ${action}: HTTP ${response.status}`);
  return response;
}

export async function runPaperOnce(f: typeof fetch = fetch, analyze = runAnalysis): Promise<void> {
  const job = await (await post(f, "claim", {})).json() as PaperClaim | null;
  if (!job) return;
  const { venue, symbol, timeframe, lease_id, bar } = job;
  const id = createHash("sha256").update(JSON.stringify(["live-paper", venue, symbol, timeframe, bar])).digest("hex");
  let finish: { verdict_id: string } | { error: string };
  try {
    const existing = await internalFetch(f, `${internalApi()}/api/v1/verdicts/${id}`, {
      headers: authHeaders(), cache: "no-store", signal: AbortSignal.timeout(10_000),
    });
    if (existing.status === 404) {
      await analyze({ venue, symbol, timeframe }, { fetch: f, paperVerdictId: id });
    } else if (!existing.ok) {
      throw new Error(`Could not check paper verdict receipt: HTTP ${existing.status}`);
    }
    finish = { verdict_id: id };
  } catch (error) {
    finish = { error: error instanceof Error ? error.message.slice(0, 240) : "Live paper observation failed." };
  }
  await post(f, "finish", { lease_id, bar, ...finish });
}

type ShadowClaim = { id: string; lease: string; venue: string; symbol: string; bar_at: number };

export async function runShadowOnce(f: typeof fetch = fetch, analyze = runAnalysis): Promise<boolean> {
  const send = async (name: string, body: object) => {
    const response = await internalFetch(f, `${internalApi()}/api/v1/learning/shadow/${name}`, {
      method: "POST", headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Shadow observer ${name}: HTTP ${response.status}`);
    return response.json();
  };
  const job = await send("claim", { engine: LIVE_ENGINE_FINGERPRINT }) as ShadowClaim | null;
  if (!job) return false;
  const { id, lease, venue, symbol } = job;
  try {
    await analyze({ venue, symbol, timeframe: "4h" }, { fetch: f, save: false, shadow: async (verdict, snapshot) => {
      await send("finish", { id, lease, verdict: {
        asOf: verdict.asOf, plan: verdict.plan, confidenceScore: verdict.confidenceScore,
        setup: verdict.setup, packetHash: verdict.packetHash, analysisSnapshot: snapshot,
        planWinProbability: verdict.planWinProbability ?? null,
      } });
    } });
  } catch {
    await send("finish", { id, lease, verdict: null });
  }
  return true;
}

/** Process one four-market cycle without running two analyses simultaneously. */
export async function drainShadow(run = runShadowOnce): Promise<void> {
  for (let market = 0; market < 4; market++) {
    if (!await run()) return;
  }
}

let shadowStarted = false;
export function startShadowLoop(): void {
  if (shadowStarted) return;
  shadowStarted = true;
  const tick = async (): Promise<void> => {
    try {
      await drainShadow();
    } catch {
      // The API may be starting. Expired leases can be reclaimed by the next cycle.
    } finally {
      const span = timeframeMs("4h");
      const elapsed = Date.now() % span;
      const delay = elapsed <= 10 * 60_000 ? 10_000 : Math.min(60_000, span - elapsed + 15_000);
      setTimeout(() => void tick(), delay).unref?.();
    }
  };
  void tick();
}

let started = false;

export function startPaperLoop(): void {
  if (started) return;
  started = true;
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runPaperOnce();
    } catch {
      // The API may be starting or the lease may have expired. A later tick can retry.
    } finally {
      busy = false;
    }
  }, 15_000).unref?.();
}
