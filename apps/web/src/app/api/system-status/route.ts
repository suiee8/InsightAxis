import { protect } from "@/server/session";
import { readFile } from "node:fs/promises";
import { appMode } from "@/server/mode";
import { internalApi } from "@/server/analysis";
import { readActiveIndex } from "@/server/phase12";
import { internalFetch, authHeaders } from "@/server/token";

type Ops = {
  freshness: { venue: string; symbol: string; last_close: number | null }[];
  evidence_configured: boolean; ai_configured: boolean; ai_test_at: number | null;
  alerts: { rules: number; push: number; telegram: boolean; last_event: number | null; push_sent: number | null };
};
async function backend<T>(path: string): Promise<T | null> {
  try {
    const r = await internalFetch(fetch, internalApi()+path, { headers: authHeaders(), signal: AbortSignal.timeout(4000), cache: "no-store" });
    return r.ok ? await r.json() as T : null;
  } catch { return null; }
}
async function recorder() {
  const path = process.env.IA_RECORDER_HEALTH_FILE;
  if (!path) return null;
  try {
    const data = JSON.parse(await readFile(path,"utf8")) as {
      updated_at?: number; last_write?: number; started_at?: number; gaps?: number | Record<string, number>;
      heartbeat_ms?: number; last_write_ms?: number; started_ms?: number; checked_utc?: string;
    };
    const updated = data.updated_at ?? data.heartbeat_ms ?? (data.checked_utc ? Date.parse(data.checked_utc) : undefined);
    if (updated == null || !Number.isFinite(updated)) return null;
    const gaps = typeof data.gaps === "number" ? data.gaps
      : data.gaps ? Object.values(data.gaps).filter(Number.isFinite).reduce((n,v)=>n+v,0) : null;
    return { updated, written: data.last_write ?? data.last_write_ms ?? null,
      started: data.started_at ?? data.started_ms ?? null, gaps };
  } catch { return null; }
}

async function handleGET() {
  const mode = appMode();
  if (mode === "demo") return Response.json({ mode, checked: Date.now(), api: null, stats: null, archive: null, recorder: null });
  const [api, index, archive, health] = await Promise.all([
    backend<Ops>("/api/v1/ops/status"), readActiveIndex().catch(() => null),
    backend<{status: string; series: {receipts:number; checksum_verified:number; flagged:number}[]}>("/api/v1/evidence/health"), recorder(),
  ]);
  return Response.json({ mode, checked: Date.now(), api, stats: index?.updated ?? null,
    archive: archive?.status === "available" ? archive.series.filter(s=>s.receipts === s.checksum_verified && s.flagged === 0).length : null, recorder: health }, {
    headers: { "cache-control": "no-store" },
  });
}

export const GET = protect(handleGET);
