import type { AnalysisSnapshot, Verdict } from "@insightaxis/agent";
import { createHash } from "node:crypto";
import type { Bar } from "@insightaxis/indicators";
import { activeMarket, ACTIVE_MARKETS } from "@/lib/markets";
import { internalApi, LIVE_ENGINE_FINGERPRINT, researchPeerReturn, runAnalysis } from "./analysis";
import { timeframeMs, type AnalyzeRequest } from "./analysis-input";
import { authHeaders } from "./token";

type Claim = AnalyzeRequest & { lease: string; close_at: number };

function capture(job: Claim, verdict: Verdict, snapshot: AnalysisSnapshot, bars: readonly Bar[], peerReturn: number | null) {
  const facts = new Map(verdict.facts.map(fact => [fact.id, fact.value]));
  const number = (id: string): number | null => {
    const value = facts.get(id);
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  const last = bars.at(-1)!;
  const span = timeframeMs(job.timeframe);
  if (last.t + span !== job.close_at || snapshot.inputs.some(input => input.last !== null &&
      input.last + timeframeMs(input.timeframe as AnalyzeRequest["timeframe"]) > job.close_at)) return null;
  const direction = snapshot.regime === "long" ? 1 : snapshot.regime === "short" ? -1 : 0;
  const window = bars.slice(-20);
  const totalVolume = window.reduce((sum, bar) => sum + bar.v, 0);
  const marketReturn = Math.log(last.c / window[0]!.c);
  const volumeRatio = totalVolume > 0 ? last.v * window.length / totalVolume : 0;
  const taker = totalVolume > 0 && window.every(bar => typeof bar.bv === "number")
    ? 2 * window.reduce((sum, bar) => sum + bar.bv!, 0) / totalVolume - 1 : null;
  const p = verdict.plan;
  const executable = p && (p.side === "long" || job.symbol.includes(":"));
  const champion = p && executable && p.targets.length ? { side: p.side, entry: p.entry, stop: p.stop,
    target1: p.targets[0]!, rr1: p.rr[0]!, invalidation: p.invalidation } : null;
  const candidates = [];
  if (champion && p && snapshot.volatilityPercentile !== null) {
    const sign = p.side === "long" ? 1 : -1;
    const stopLevels = sign > 0 ? "sup" : "res";
    const baseRisk = Math.abs(p.entry - p.stop);
    const atr = number("atr.14");
    const stops = [p.stop];
    if (atr && atr > 0) {
      for (const suffix of [1, 2, 3]) {
        const level = number(`lvl.${stopLevels}${suffix}`);
        if (level === null) continue;
        const stop = level - sign * 0.25 * atr;
        const distance = (p.entry - stop) * sign;
        if (stop > 0 && distance >= 0.5 * atr && distance <= 5 * atr && Math.abs(distance - baseRisk) >= 0.25 * atr)
          stops.push(stop);
        if (stops.length === 2) break;
      }
    }
    for (const stop of stops) for (const target of p.targets) {
      const room = (target - p.entry) * sign;
      const rr = room / Math.abs(p.entry - stop);
      if (rr >= 1 && (p.entry + target) * 0.0012 <= room * 0.25)
        candidates.push({ ...champion, stop, target1: target, rr1: rr });
    }
  }
  return { as_of: verdict.asOf, first_at: Math.min(...snapshot.inputs.flatMap(item => item.first === null ? [] : [item.first])),
    packet_hash: verdict.packetHash, inputs_hashes: snapshot.inputs.map(item => item.sha256),
    confidence: verdict.confidenceScore / 100,
    volatility: snapshot.volatilityPercentile === null ? null : snapshot.volatilityPercentile / 100,
    trend: direction, market_return: marketReturn, volume_ratio: volumeRatio, champion, candidates,
    context: { taker_imbalance: taker, funding_pct: number("deriv.funding"), open_interest: number("deriv.oi"),
      market_return: marketReturn, volume_ratio: volumeRatio,
      relative_return: peerReturn === null ? null : marketReturn - peerReturn } };
}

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
    const response = await fetch(`${internalApi()}/api/v1/learning/quant/${path}`, {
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
