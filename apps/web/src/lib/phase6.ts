import evidence from "./phase6.json";

const passed = evidence.filter(row => row.gates === 5).length;
const explanations = {
  gates: `${passed} of ${evidence.length} historical tests passed all five gates. No forward result has been validated.`,
  sample: `${evidence.filter(row => row.priced === 0).length} tests had no priced calls. A missing interval does not establish an edge.`,
  costs: "The historical replay charged 12 basis points per round trip plus signed funding.",
  coverage: "Coverage is the share of eligible opportunities with a call. Missing open interest limits Unwind coverage.",
};

// A provider may select a computed explanation. It cannot supply text or numbers.
export function explanation(key: unknown): string {
  if (typeof key !== "string" || !Object.hasOwn(explanations, key)) throw Error("Unrecognized explanation");
  return explanations[key as keyof typeof explanations];
}

export function currentRead(
  request: { venue: string; symbol: string; timeframe: string },
  bars: readonly { t: number; c: number }[], duration: number, now = Date.now(),
) {
  const last = bars.at(-1);
  if (!last || !Number.isFinite(last.t) || !Number.isFinite(last.c) || last.c <= 0 ||
      !(duration > 0) || last.t + duration > now || now >= last.t + 2 * duration ||
      bars.some((bar, i) => i > 0 && bar.t !== bars[i-1]!.t + duration)) {
    throw Error("Missing or stale closed candles");
  }
  // This frozen study has no qualified historical rule or completed forward approval.
  return { venue: request.venue, symbol: request.symbol, timeframe: request.timeframe,
    asOf: last.t + duration, verdict: "No call", biasLabel: "No call", plan: null,
    summary: explanations.gates, overlay: [], recorded: false };
}
