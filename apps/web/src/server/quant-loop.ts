import { capture } from "./adaptive-capture";
import { createHash } from "node:crypto";
import type { Bar } from "@insightaxis/indicators";
import { activeMarket, ACTIVE_MARKETS } from "@/lib/markets";
import { internalApi, LIVE_ENGINE_FINGERPRINT, researchPeerReturn, runAnalysis } from "./analysis";
import { timeframeMs, type AnalyzeRequest } from "./analysis-input";
import { internalFetch, authHeaders } from "./token";

type Claim = AnalyzeRequest & { lease: string; close_at: number };

function candleSnapshot(): typeof fetch {
  const reads = new Map<string, Promise<{ body: ArrayBuffer; init: ResponseInit }>>();
  return async (url, init) => {
    const key = String(url);
    if (!key.includes("/api/v1/candles?") || !key.includes("paper_research=true")) return fetch(url, init);
    let read = reads.get(key);
    if (!read) {
      read = fetch(url, init).then(async response => {
        if (!response.ok) reads.delete(key);
        return { body: await response.arrayBuffer(), init: { status: response.status, headers: response.headers } };
      }).catch(error => {
        reads.delete(key);
        throw error;
      });
      reads.set(key, read);
    }
    const snapshot = await read;
    return new Response(snapshot.body, snapshot.init);
  };
}

let started = false;
export function startQuantLoop(): void {
  if (started) return;
  started = true;
  async function send(path: string, body: object) {
    const response = await internalFetch(fetch, `${internalApi()}/api/v1/learning/quant/${path}`, {
      method: "POST", headers: { "content-type": "application/json", ...authHeaders() }, body: JSON.stringify(body),
      cache: "no-store", signal: AbortSignal.timeout(6_000),
    });
    return response.ok ? response.json() : null;
  }
  let snapshotClose = 0;
  let snapshotFetch = candleSnapshot();
  const tick = async () => {
    try {
      for (let attempt = 0; attempt < 16; attempt++) {
        const job = await send("claim", { engine: LIVE_ENGINE_FINGERPRINT }) as Claim | null;
        if (!job) break;
        if (job.close_at !== snapshotClose) {
          snapshotClose = job.close_at;
          snapshotFetch = candleSnapshot();
        }
        const market = activeMarket(job.venue, job.symbol);
        const peer = market && ACTIVE_MARKETS.find(other => other.assetClass === market.assetClass && other.symbol !== job.symbol);
        let coverage: readonly Bar[] = [];
        try {
          await runAnalysis(job, { fetch: snapshotFetch, save: false, researchCoverage: bars => { coverage = bars; }, research: async (verdict, snapshot, bars) => {
            const relative = peer ? await researchPeerReturn({ ...job, venue: peer.venue, symbol: peer.symbol }, job.close_at, snapshotFetch) : null;
            await send("finish", { lease: job.lease, capture: capture(job, verdict, snapshot, bars, relative) });
          } });
        } catch {
          const last = coverage.at(-1);
          const capture = last && last.t + timeframeMs(job.timeframe) === job.close_at ? {
            as_of: last.t, first_at: coverage[0]!.t, packet_hash: createHash("sha256").update(JSON.stringify(coverage)).digest("hex"),
            inputs_hashes: [], confidence: 0, volatility: null, trend: 0, market_return: 0, volume_ratio: 0,
            champion: null, candidates: [], context: { closed_bars: coverage.length, status: "analysis_unavailable" },
          } : null;
          await send("finish", { lease: job.lease, capture });
        }
      }
    } catch {
      // A restarting API leaves the durable lease available to retry.
    } finally {
      const elapsed = Date.now() % timeframeMs("15m");
      setTimeout(() => void tick(), elapsed <= 600_000 ? 10_000 : Math.min(60_000, 915_000 - elapsed)).unref?.();
    }
  };
  void tick();
}
