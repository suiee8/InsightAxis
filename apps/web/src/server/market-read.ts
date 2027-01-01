import { currentRead } from "@/lib/phase6";
import { parseRequest, timeframeMs, toBars, toInstrument, type AnalyzeRequest, type CandlesResponse } from "./analysis-input";
import { publicMarket } from "./public-market";

export async function closedMarket(request: AnalyzeRequest) {
  const params = new URLSearchParams({ ...request, limit: "500" });
  const response = await publicMarket("/api/v1/candles", params);
  const data: CandlesResponse = await response.json();
  if (!response.ok || !data.columns || data.stale || data.delayed || data.instrument?.delayed || data.verdict_block || data.instrument?.symbol !== request.symbol || data.instrument.venue !== request.venue || /demo|fixture/i.test(data.source ?? "")) throw Error("No current candles");
  const { bars } = toBars(data.columns, true);
  const last = bars.at(-1);
  const tfMs = timeframeMs(request.timeframe);
  if (!last || Date.now() - last.t > 2 * tfMs + 30000) throw Error("Missing latest close");
  return { bars, tfMs, timeframe: request.timeframe, instrument: toInstrument(data,last.c) };
}

export async function marketRead(params: URLSearchParams) {
  const request = parseRequest(Object.fromEntries(params));
  if (typeof request === "string") return Response.json({ detail: request }, { status: 422 });
  try {
    const market = await closedMarket(request);
    const result = currentRead(request, market.bars, market.tfMs);
    return Response.json(result, { headers: { "cache-control": "no-store", "x-ia-source": "binance" } });
  } catch {
    return Response.json({ detail: "Current closed candles are unavailable." }, { status: 503 });
  }
}
