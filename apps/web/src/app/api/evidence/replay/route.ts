import { after, NextResponse } from "next/server";
import { AnalysisError } from "@/server/analysis";
import { sameOrigin } from "@/server/guard";
import { parseReplay, PRECOMPUTE_BARS, runReplay } from "@/server/replay";

export const maxDuration = 900;

type Job = { status: "running" | "done" | "failed"; detail?: string; completed?: number; total?: number };
type Jobs = { active: string | null; byMarket: Map<string, Job> };
const globalJobs = globalThis as typeof globalThis & { insightAxisReplayJobs?: Jobs };
const jobs = globalJobs.insightAxisReplayJobs ??= { active: null, byMarket: new Map() };
const marketKey = (venue: string, symbol: string, timeframe: string) => JSON.stringify([venue, symbol, timeframe]);

export function GET(req: Request): Response {
  const q = new URL(req.url).searchParams;
  const key = marketKey(q.get("venue") ?? "", q.get("symbol") ?? "", q.get("timeframe") ?? "");
  return NextResponse.json(jobs.byMarket.get(key) ?? { status: jobs.active ? "busy" : "idle" }, {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  const data = await req.json().catch(() => null) as Record<string, unknown> | null;
  const parsed = parseReplay({
    venue: data?.venue, symbol: data?.symbol, timeframe: data?.timeframe, bars: PRECOMPUTE_BARS,
  });
  if (typeof parsed === "string") return NextResponse.json({ detail: parsed }, { status: 422 });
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
