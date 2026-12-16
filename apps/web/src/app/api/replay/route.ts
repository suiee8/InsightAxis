import { protect } from "@/server/session";
﻿import { NextResponse } from "next/server";
import { AnalysisError } from "@/server/analysis";
import { sameOrigin } from "@/server/guard";
import { parseReplay, runReplay } from "@/server/replay";

export const maxDuration = 300;

// One active replay and two waiting slots. Do not start abandoned requests.
let running = false;
const waiting: Array<()=>void> = [];
async function acquire(signal:AbortSignal) {
  if (!running) { running=true; return true; }
  if (waiting.length>=2 || signal.aborted) return false;
  return new Promise<boolean>(resolve=>{
    const start=()=>{cleanup();resolve(true);};
    const expire=()=>{
      const index=waiting.indexOf(start);
      if(index>=0) waiting.splice(index,1);
      cleanup();resolve(false);
    };
    const timer=setTimeout(expire,15000);
    const cleanup=()=>{clearTimeout(timer);signal.removeEventListener("abort",expire);};
    waiting.push(start);
    signal.addEventListener("abort",expire,{once:true});
  });
}

async function handlePOST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return NextResponse.json({ detail: "Send JSON." }, { status: 415 });
  const parsed = parseReplay(await req.json().catch(() => null));
  if (typeof parsed === "string") return NextResponse.json({ detail: parsed }, { status: 422 });
  if (!await acquire(req.signal)) return NextResponse.json({ detail: "Replay capacity reached. Try again later." }, { status: 429 });
  try {
    return NextResponse.json(await runReplay(parsed), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof AnalysisError) return NextResponse.json({ detail: e.message }, { status: e.status });
    console.error("replay failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ detail: "The replay failed unexpectedly." }, { status: 500 });
  } finally {
    const next=waiting.shift();
    if(next) next(); else running=false;
  }
}

export const POST = protect(handlePOST);
