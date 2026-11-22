import type { Bar } from "@insightaxis/indicators";
import type { AnalyzeInput, LlmClient, LlmRequest, LlmResult } from "../src";
import type { ChatMessage } from "../src";
import type { Instrument, ProviderRef } from "../src";

export const MIN = 60_000;

/** Deterministic trending random walk (fixed seed). Test input only. */
export function series(n: number, seed = 7, opts: { drift?: number; vol?: number; bv?: boolean; start?: number } = {}): Bar[] {
  let s = seed >>> 0;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const drift = opts.drift ?? 0.02;
  const vol = opts.vol ?? 0.6;
  let prev = opts.start ?? 100;
  const out: Bar[] = [];
  for (let i = 0; i < n; i++) {
    // Slow wave on top of the drift, so swings of several sizes exist.
    const wave = Math.sin(i / 23) * 0.35;
    const c = Math.max(1, prev + drift + wave + (rnd() - 0.5) * 2 * vol);
    const h = Math.max(prev, c) + rnd() * vol * 0.6;
    const l = Math.min(prev, c) - rnd() * vol * 0.6;
    const v = 100 + rnd() * 50;
    const b: Bar = { t: i * MIN, o: prev, h, l, c, v, closed: true };
    if (opts.bv) b.bv = v * (0.3 + 0.4 * rnd() + (c > prev ? 0.15 : -0.1));
    out.push(b);
    prev = c;
  }
  return out;
}

export const binanceSpot: Instrument = { symbol: "BTCUSDT", venue: "binance", assetClass: "crypto", marketType: "spot", delayed: false, precision: 2, transport: "ws" };
export const bybitSpot: Instrument = { ...binanceSpot, venue: "bybit" };
export const stock: Instrument = { symbol: "AAPL", venue: "yahoo", assetClass: "stock", marketType: "spot", delayed: true, precision: 2, transport: "poll" };

export function input(over: Partial<AnalyzeInput> & { bars?: Bar[] } = {}): AnalyzeInput {
  const bars = over.bars ?? series(400, 7, { bv: true });
  return { instrument: binanceSpot, timeframe: "1m", tfMs: MIN, now: 1_700_000_000_000, ...over, bars };
}

export const provider: ProviderRef = { id: "p1", label: "Mock", preset: "custom", model: "mock-1" };

/** Replays the given answers in order; records every request. */
export class MockLlm implements LlmClient {
  readonly requests: LlmRequest[] = [];
  private k = 0;
  constructor(private readonly answers: (string | ChatMessage | LlmResult)[]) {}
  async complete(req: LlmRequest): Promise<LlmResult> {
    this.requests.push(req);
    const a = this.answers[Math.min(this.k++, this.answers.length - 1)] as string | ChatMessage | LlmResult;
    if (typeof a === "string") return { ok: true, message: { role: "assistant", content: a }, provider, attempts: [{ provider: "p1", model: "mock-1", ok: true }] };
    if ("ok" in a) return a;
    return { ok: true, message: a, provider, attempts: [{ provider: "p1", model: "mock-1", ok: true }] };
  }
}
