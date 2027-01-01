import { protect } from "@/server/session";
import { NextResponse } from "next/server";
import { checkedMarketBars } from "@/server/analysis";
import { parseRequest, timeframeMs } from "@/server/analysis-input";
import { sameOrigin } from "@/server/guard";
import { currentRead } from "@/lib/phase6";

async function handlePOST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  if (!req.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ detail: "Send JSON." }, { status: 415 });
  const parsed = parseRequest(await req.json().catch(() => null));
  if (typeof parsed === "string") return NextResponse.json({ detail: parsed }, { status: 422 });
  try {
    const result = currentRead(parsed, await checkedMarketBars(parsed), timeframeMs(parsed.timeframe));
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ detail: "Closed candles are missing or stale. No verdict available." }, { status: 503 });
  }
}

export const POST = protect(handlePOST);
