import { protect } from "@/server/session";
import { after, NextResponse } from "next/server";
import { activeMarket } from "@/lib/markets";
import { AnalysisError } from "@/server/analysis";
import { sameOrigin } from "@/server/guard";
import { parseReplay, PRECOMPUTE_BARS, runReplay } from "@/server/replay";

const preferWorker = () => process.env.IA_PHASE12_REPLAY !== undefined
  || process.env.IA_PHASE12_WORKER_URL !== undefined || process.env.NODE_ENV === "development";

function workerUrl(): string | null {
  if (process.env.IA_PHASE12_REPLAY === "0") return null;
  const configured = process.env.IA_PHASE12_WORKER_URL
    ?? (process.env.NODE_ENV === "development" || process.env.IA_PHASE12_REPLAY === "1" ? "http://127.0.0.1:3012" : "");
  if (!configured) return null;
  let worker: URL;
  try { worker = new URL(configured); } catch { return null; }
  return worker.protocol === "http:" && ["127.0.0.1", "localhost"].includes(worker.hostname)
    && !worker.username && !worker.password ? worker.origin : null;
}

async function proxy(req: Request) {
  const worker = workerUrl();
  if (!worker) return NextResponse.json({ detail: "The local replay worker is disabled." }, { status: 503 });
  const write = req.method === "POST";
  if (write && (!sameOrigin(req) || !req.headers.get("content-type")?.includes("application/json"))) {
    return NextResponse.json({ detail: "Use a same-origin JSON request." }, { status: 403 });
  }
  try {
    const upstream = await fetch(`${worker}/api/evidence/replay${new URL(req.url).search}`, {
      method: req.method, signal: AbortSignal.timeout(8_000), cache: "no-store", redirect: "error",
      headers: write ? { "content-type": "application/json" } : undefined,
      body: write ? await req.text() : undefined,
    });
    return new Response(upstream.body, { status: upstream.status, headers: {
      "content-type": "application/json", "cache-control": "no-store",
    } });
  } catch {
    return NextResponse.json({ detail: "The configured local replay worker is offline." }, { status: 503 });
  }
}

export const maxDuration = 300;

type Job = { status: "running" | "done" | "failed"; detail?: string; completed?: number; total?: number };
type Jobs = { active: string | null; byMarket: Map<string, Job> };
const globalJobs = globalThis as typeof globalThis & { insightAxisReplayJobs?: Jobs };
const jobs = globalJobs.insightAxisReplayJobs ??= { active: null, byMarket: new Map() };
const marketKey = (venue: string, symbol: string, timeframe: string) => JSON.stringify([venue, symbol, timeframe]);

async function handleGET(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams;
  if (!activeMarket(q.get("venue") ?? "", q.get("symbol") ?? "")) {
    return NextResponse.json({ detail: "Market not supported." }, { status: 404 });
  }
  if (preferWorker() && !workerUrl()) {
    return NextResponse.json({ status: "unavailable", detail: "The local replay worker is disabled." },
      { headers: { "cache-control": "no-store" } });
  }
  if (preferWorker()) return proxy(req);
  const key = marketKey(q.get("venue") ?? "", q.get("symbol") ?? "", q.get("timeframe") ?? "");
  return NextResponse.json(jobs.byMarket.get(key) ?? { status: jobs.active ? "busy" : "idle" }, {
    headers: { "cache-control": "no-store" },
  });
}

async function handlePOST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  const data = await req.clone().json().catch(() => null) as Record<string, unknown> | null;
  const parsed = parseReplay({
    venue: data?.venue, symbol: data?.symbol, timeframe: data?.timeframe, bars: PRECOMPUTE_BARS,
  });
  if (typeof parsed === "string") return NextResponse.json({ detail: parsed }, { status: 422 });
  if (preferWorker()) return proxy(req);
  if (jobs.active) return NextResponse.json({ detail: "A pre-holdout replay is already running." }, { status: 429 });

  const key = marketKey(parsed.venue, parsed.symbol, parsed.timeframe);
  jobs.active = key;
  jobs.byMarket.delete(key);
  jobs.byMarket.set(key, { status: "running" });
  if (jobs.byMarket.size > 32) jobs.byMarket.delete(jobs.byMarket.keys().next().value as string);
  after(async () => {
    try {
      await runReplay(parsed, fetch, true, {
        progress: (completed, total) => jobs.byMarket.set(key, { status: "running", completed, total }),
      });
      jobs.byMarket.set(key, { status: "done" });
    } catch (error) {
      const detail = error instanceof AnalysisError ? error.message : "Pre-holdout replay failed unexpectedly.";
      jobs.byMarket.set(key, { status: "failed", detail });
    } finally {
      jobs.active = null;
    }
  });
  return NextResponse.json({ status: "running" }, { status: 202 });
}

export const GET = protect(handleGET);

export const POST = protect(handlePOST);
