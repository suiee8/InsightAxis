import { protect } from "@/server/session";
import { NextResponse } from "next/server";
import { policy } from "@/lib/plan-quality";
import { analyzePerp } from "@/server/perp-plan";
import { AnalysisError, runAnalysis } from "@/server/analysis";
import { parseRequest } from "@/server/analysis-input";
import { sameOrigin } from "@/server/guard";

export const maxDuration = 300;

/** At most this many analyses at once: each can spend the user's provider quota. */
const MAX_RUNNING = 2;
let running = 0;

async function handlePOST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return NextResponse.json({ detail: "Send JSON." }, { status: 415 });
  const body: unknown = await req.json().catch(() => null);
  const parsed = parseRequest(body);
  if (typeof parsed === "string") return NextResponse.json({ detail: parsed }, { status: 422 });
  if (running >= MAX_RUNNING) return NextResponse.json({ detail: "Two analyses are already running. Wait for one to finish." }, { status: 429 });
  running++;
  try {
    let settings;
    try { settings=policy((body as {policy?:unknown}).policy); }
    catch {return NextResponse.json({detail:"Invalid plan settings."},{status:422});}
    const verdict = (body as {paperPlan?:boolean}).paperPlan === true
      ? await analyzePerp(parsed,Date.now,settings) : await runAnalysis(parsed);
    return NextResponse.json(verdict, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof AnalysisError && (body as {paperPlan?:boolean}).paperPlan===true &&
        (e.status===503 || e.message==="No measurable range in this window.")) {
      return NextResponse.json({tier:"No trade",verdict:"No trade",symbol:parsed.symbol,timeframe:parsed.timeframe,
        codes:[e.status===503?"STALE":"RISK"],reasons:[e.message],unavailable:true,saved:false,
        candidates:[],overlay:[],chosen:null,best:null},{headers:{"cache-control":"no-store"}});
    }
    if (e instanceof AnalysisError) return NextResponse.json({ detail: e.message }, { status: e.status });
    // Never echo internals: an unexpected error may carry request details.
    console.error("analysis failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ detail: "The analysis failed unexpectedly." }, { status: 500 });
  } finally {
    running--;
  }
}

export const POST = protect(handlePOST);
