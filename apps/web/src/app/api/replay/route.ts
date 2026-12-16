import { protect } from "@/server/session";
﻿import { NextResponse } from "next/server";
import { AnalysisError } from "@/server/analysis";
import { sameOrigin } from "@/server/guard";
import { parseReplay, runReplay } from "@/server/replay";

export const maxDuration = 300;

/** One replay at a time: it is CPU-bound and runs in this server process. */
let running = false;

async function handlePOST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return NextResponse.json({ detail: "Send JSON." }, { status: 415 });
  const parsed = parseReplay(await req.json().catch(() => null));
  if (typeof parsed === "string") return NextResponse.json({ detail: parsed }, { status: 422 });
  if (running) return NextResponse.json({ detail: "A replay is already running. Wait for it to finish." }, { status: 429 });
  running = true;
  try {
    return NextResponse.json(await runReplay(parsed), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof AnalysisError) return NextResponse.json({ detail: e.message }, { status: e.status });
    console.error("replay failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ detail: "The replay failed unexpectedly." }, { status: 500 });
  } finally {
    running = false;
  }
}

export const POST = protect(handlePOST);
