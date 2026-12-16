import { describe, expect, it } from "vitest";
import { hashPacket } from "@insightaxis/agent";
import { AnalysisError, researchPeerReturn, runAnalysis } from "./analysis";
import { higherTimeframe, parseRequest, toBars, toMacro, type CandlesPayload, type Timeframe } from "./analysis-input";
import { sampleBook } from "./book-sampler";
import { allowedProxy, sameOrigin } from "./guard";

/** Deterministic walk used as the API's candle response. Test input only. */
function payload(n: number, seed: number, withBv: boolean, forming = true): CandlesPayload {
  let s = seed >>> 0;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const p: CandlesPayload = { ts: [], o: [], h: [], l: [], c: [], v: [], bv: [], is_closed: [] };
  let prev = 100;
  for (let i = 0; i < n; i++) {
    const c = Math.max(1, prev + 0.02 + Math.sin(i / 23) * 0.35 + (rnd() - 0.5) * 1.2);
    const v = 100 + rnd() * 50;
    p.ts.push(i * 60_000);
    p.o.push(prev);
    p.h.push(Math.max(prev, c) + rnd() * 0.4);
    p.l.push(Math.min(prev, c) - rnd() * 0.4);
    p.c.push(c);
    p.v.push(v);
    p.bv?.push(withBv ? v * (0.3 + 0.4 * rnd()) : null);
    p.is_closed.push(!(forming && i === n - 1));
    prev = c;
  }
  return p;
}

interface World {
  venue?: string;
  assetClass?: string;
  marketType?: string;
  bv?: boolean;
  status?: { configured: number; tools_eligible: number };
  llm?: (body: { messages: { content: string }[]; tools?: unknown }) => unknown;
  stale?: boolean;
  verdictBlock?: { tf: Timeframe; reason: string };
  derivatives?: unknown;
  gate?: { open: boolean; reason: string };
  missing?: string[];
  changeCandles?: (payload: CandlesPayload) => CandlesPayload;
}

function world(w: World = {}): { f: typeof fetch; calls: { url: string; method: string; body: string | undefined }[] } {
  const calls: { url: string; method: string; body: string | undefined }[] = [];
  const venue = w.venue ?? "binance";
  const json = (o: unknown, status = 200): Response => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const f = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ url, method: init?.method ?? "GET", body });
    const u = new URL(url);
    if (u.pathname === "/api/v1/ledger/calibration") return w.gate ? json({ strong_gate: w.gate, fingerprint: u.searchParams.get("fingerprint") }) : json({ detail: "no" }, 404);
    if (u.pathname === "/api/v1/candles") {
      const tf = u.searchParams.get("timeframe") as Timeframe;
      if (w.missing?.includes(tf)) return json({ detail: "unsupported timeframe" }, 422);
      const columns = payload(tf === "1m" ? 600 : 300, tf === "1m" ? 5 : 9, w.bv ?? venue === "binance");
      return json({
        instrument: { venue, symbol: u.searchParams.get("symbol"), asset_class: w.assetClass ?? "crypto", market_type: w.marketType ?? "spot", delayed: false, transport: "direct", price_precision: 2 },
        delayed: false,
        stale: w.stale ?? false,
        verdict_block: w.verdictBlock?.tf === tf ? w.verdictBlock.reason : undefined,
        columns: w.changeCandles ? w.changeCandles(columns) : columns,
      });
    }
    if (u.pathname === "/api/v1/derivatives") return json(w.derivatives ?? { available: false, reason: "none" });
    if (u.pathname === "/api/v1/quotes") return json({ quotes: { "gate:SPYX/USDT": { last: 18.5, change_pct: -1.2, delayed: false } }, errors: {} });
    if (u.pathname === "/api/v1/ai/status") return json(w.status ?? { configured: 0, tools_eligible: 0, chain: [] });
    if (u.pathname === "/api/v1/ai/complete") {
      const req = JSON.parse(body ?? "{}") as { messages: { content: string }[]; tools?: unknown };
      const out = w.llm?.(req);
      return json(out ?? { ok: false, code: "no_provider", error: "none", attempts: [] });
    }
    if (u.pathname === "/api/v1/verdicts") return json({ id: "x" }, 201);
    return json({ detail: "not found" }, 404);
  }) as typeof fetch;
  return { f, calls };
}

const req = { venue: "binance", symbol: "BTC/USDT", timeframe: "1m" as const };
const ok = (content: string) => ({ ok: true, message: { role: "assistant", content }, provider: { id: "p", label: "Mock", preset: "custom", model: "mock-1" }, attempts: [{ provider: "Mock", model: "mock-1", ok: true, ms: 5 }] });
const answer = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ bias: "neutral", plan_id: null, summary: "Price is [[price.last]]. The wave count may be a diagonal that the engine does not model.", reasons: ["RSI 14 reads [[rsi14]]."], risks: [], acknowledges_unmodelled_structure: true, ...extra });

describe("input helpers", () => {
  it("uses closed peer candles only when they end at the requested research close", async () => {
    const { f, calls } = world();
    const bars = toBars(payload(600, 5, true)).bars;
    const close = bars.at(-1)!.t + 60_000;
    await expect(researchPeerReturn(req, close, f)).resolves.toBeCloseTo(Math.log(bars.at(-1)!.c / bars.at(-20)!.c));
    await expect(researchPeerReturn(req, close + 60_000, f)).resolves.toBeNull();
    await expect(researchPeerReturn(req, close, world({ stale: true }).f)).resolves.toBeNull();
    expect(new URL(calls[0]!.url).searchParams.get("paper_research")).toBe("true");
  });

  it("splits closed bars from the forming bar and keeps the taker split only where present", () => {
    const { bars, forming } = toBars(payload(50, 1, true));
    expect(bars).toHaveLength(49);
    expect(forming).not.toBeNull();
    expect(bars.every((b) => b.closed && typeof b.bv === "number")).toBe(true);
    expect(toBars(payload(50, 1, false)).bars.every((b) => b.bv === undefined)).toBe(true);
  });
  it("picks one higher timeframe", () => {
    const m: [Timeframe, Timeframe | null][] = [["1m", "4h"], ["15m", "4h"], ["30m", "1d"], ["1h", "1d"], ["4h", "1d"], ["6h", "1d"], ["12h", null], ["1d", null]];
    for (const [a, b] of m) expect(higherTimeframe(a)).toBe(b);
  });
  it("validates the request", () => {
    expect(parseRequest(req)).toEqual(req);
    for (const bad of [null, {}, { ...req, timeframe: "7m" }, { ...req, venue: "Bin ance" }, { ...req, symbol: "btc usdt" }, { ...req, symbol: "A".repeat(80) }]) expect(typeof parseRequest(bad)).toBe("string");
  });
  it("maps macro quotes and reports none as unavailable", () => {
    expect(toMacro({ quotes: { "gate:SPYX/USDT": { last: 18, change_pct: null, delayed: false } } })?.quotes).toEqual([{ id: "spx", label: "SPDR S&P 500 ETF xStock (SPYX/USDT)", last: 18, changePct: null, delayed: false }]);
    expect(toMacro({ quotes: {} })).toBeNull();
    expect(toMacro({})).toBeNull();
  });
});

describe("runAnalysis", () => {
  it("passes frozen features to storage and renders the recorded adaptive veto", async () => {
    const w = world();
    const fetch: typeof globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/api/v1/verdicts")) {
        const body = JSON.parse(String(init?.body));
        expect(body.adaptiveCapture.packet_hash).toBe(body.packetHash);
        expect(body.adaptiveCapture.as_of).toBe(body.asOf);
        return Response.json({ adaptivePatch: { bias: "no_trade", plan: null, overlay: [],
          adaptive: { action: "rejected", choice: "skip", loss: 0.4 } } });
      }
      return w.f(url, init);
    };
    const result = await runAnalysis({ ...req, timeframe: "1h" }, { fetch, sample: async () => null });
    expect(result.recorded).toBe(true);
    expect(result.adaptive?.action).toBe("rejected");
    expect(result.plan).toBeNull();
    expect(result.overlay.some(x => x.group === "plan")).toBe(false);
  });

  it("starts one live book sample before the main candle read finishes", async () => {
    const w = world();
    const samples: string[] = [];
    const verdict = runAnalysis(req, {
      fetch: w.f,
      sample: async symbol => { samples.push(symbol); return null; },
    });
    expect(samples).toEqual(["btcusdt"]);
    await verdict;
    expect(samples).toHaveLength(1);
  });

  it("with no provider configured returns an engine-only verdict and never calls the model", async () => {
    const w = world();
    const v = await runAnalysis(req, { fetch: w.f, sample: async () => ({ obi: 0.2, bid: 5, ask: 3, levels: 10, samples: 9 }) });
    expect(v.source).toBe("engine");
    expect(v.provider).toBeNull();
    expect(v.fallbackReason).toMatch(/No AI provider/);
    expect(w.calls.some((c) => c.url.includes("/ai/complete"))).toBe(false);
    expect(v.enginesUsed.map((e) => e.id)).toEqual(expect.arrayContaining(["indicators", "patterns", "ew-engine"]));
    expect(v.facts.some((f) => f.id === "price.last")).toBe(true);
    const saved = JSON.parse(w.calls.find(call => call.url.endsWith("/api/v1/verdicts"))!.body!);
    expect(v.recorded).toBe(true);
    expect(hashPacket(saved.analysisSnapshot.packet)).toBe(v.packetHash);
    expect(saved.analysisSnapshot.inputs[0]).toMatchObject({ timeframe: "1m", count: 599, last: v.asOf });
  });

  it("sends one call with the packet, records provider and model, and saves the verdict", async () => {
    const w = world({ status: { configured: 1, tools_eligible: 0 }, llm: () => ok(answer()) });
    const v = await runAnalysis(req, { fetch: w.f, sample: async () => null });
    expect(v.source).toBe("model");
    expect(v.provider).toEqual({ id: "p", label: "Mock", preset: "custom", model: "mock-1" });
    expect(w.calls.filter((c) => c.url.includes("/ai/complete"))).toHaveLength(1);
    const first = JSON.parse(w.calls.find((c) => c.url.includes("/ai/complete"))?.body ?? "{}") as { tools?: unknown; messages: { content: string }[] };
    expect(first.tools).toBeUndefined();
    expect(first.messages[1]?.content).toContain('"unavailable"');
    const saved = w.calls.find((c) => c.url.endsWith("/api/v1/verdicts"));
    const enrollment = JSON.parse(saved?.body ?? "{}") as { engineFingerprint?: string; paperReferenceFingerprint?: string };
    expect(enrollment.engineFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(enrollment.engineFingerprint).not.toBe(enrollment.paperReferenceFingerprint);
    expect(saved?.method).toBe("POST");
    expect(JSON.parse(saved?.body ?? "{}").id).toBe(v.id);
  });

  it("an invalid model answer ends as an engine-only verdict that says why", async () => {
    const w = world({ status: { configured: 1, tools_eligible: 0 }, llm: () => ok(answer({ summary: "Price is 106.48 and rising." })) });
    const v = await runAnalysis(req, { fetch: w.f, sample: async () => null });
    expect(v.source).toBe("engine");
    expect(v.fallbackReason).toMatch(/failed validation twice/);
    expect(v.attempts).toHaveLength(2);
  });

  it("offers tools only when the API says a provider is eligible", async () => {
    const w = world({ status: { configured: 1, tools_eligible: 1 }, llm: () => ({ ok: false, code: "tools_not_allowed", error: "x", attempts: [] }) });
    await runAnalysis(req, { fetch: w.f, sample: async () => null });
    const bodies = w.calls.filter((c) => c.url.includes("/ai/complete")).map((c) => JSON.parse(c.body ?? "{}") as { tools?: unknown });
    expect(bodies[0]?.tools).toBeDefined();
    expect(bodies.length).toBeGreaterThan(1);
  });

  it("uses spot order flow and rejects retired venues before fetching", async () => {
    const w = world();
    const a = await runAnalysis(req, { fetch: w.f,
      sample: async () => ({ obi: 0.4, bid: 8, ask: 3, levels: 10, samples: 12 }), save: false });
    expect(a.facts.some((f) => f.id === "flow.obi")).toBe(true);
    const rejected = world();
    await expect(runAnalysis({ ...req, venue: "bybit" }, { fetch: rejected.f })).rejects.toMatchObject({ status: 404 });
    expect(rejected.calls).toEqual([]);
  });

  it("uses funding context for metal perpetuals without fetching external macro assets", async () => {
    const w = world({ marketType: "perp", assetClass: "commodity",
      derivatives: { available: true, funding_rate: 0.0007, open_interest: 1200 } });
    const v = await runAnalysis({ ...req, symbol: "XAU/USDT:USDT" }, { fetch: w.f, save: false });
    expect(v.unavailable.map((u) => u.id)).not.toContain("derivatives");
    expect(v.unavailable.map((u) => u.id)).toContain("macro");
    expect(w.calls.some((call) => call.url.includes("/quotes"))).toBe(false);
  });

  it("loads 1d, 4h, 1h and 15m for the per-timeframe table, and a missing timeframe becomes an unavailable row", async () => {
    const w = world({ missing: ["4h"] });
    const v = await runAnalysis({ ...req, timeframe: "1h" }, { fetch: w.f, sample: async () => null, save: false });
    const asked = w.calls.filter((c) => c.url.includes("/api/v1/candles")).map((c) => new URL(c.url).searchParams.get("timeframe"));
    expect(asked.sort()).toEqual(["15m", "1d", "1h", "4h"].sort());
    expect(v.timeframes.map((r) => r.timeframe)).toEqual(["1d", "4h", "1h", "15m"]);
    expect(v.timeframes.find((r) => r.timeframe === "4h")?.bias).toBe("unavailable");
    expect(v.timeframes.find((r) => r.timeframe === "1h")?.chart).toBe(true);
  });

  it("copies the ledger's Strong gate onto the verdict, and treats an unreadable ledger as closed", async () => {
    const closed = await runAnalysis(req, { fetch: world().f, sample: async () => null, save: false });
    expect(closed.strongGate).toBeNull();
    expect(closed.biasLabel.startsWith("Strong")).toBe(false);
    const open = await runAnalysis(req, { fetch: world({ gate: { open: true, reason: "proven" } }).f, sample: async () => null, save: false });
    expect(open.strongGate).toEqual({ open: true, reason: "proven" });
  });

  it("refuses a gap in the main or a higher feed before saving a verdict", async () => {
    for (const tf of ["1m", "4h"] as const) {
      const reason = `${tf} feed has a candle gap.`;
      const fixture = world({ verdictBlock: { tf, reason } });
      await expect(runAnalysis(req, { fetch: fixture.f })).rejects.toMatchObject({ status: 503, message: reason });
      expect(fixture.calls.some((c) => c.url.endsWith("/api/v1/verdicts"))).toBe(false);
    }
  });

  it("refuses stale data", async () => {
    await expect(runAnalysis(req, { fetch: world({ stale: true }).f, save: false })).rejects.toBeInstanceOf(AnalysisError);
  });

  it("rejects invalid candle inputs before recording a verdict", async () => {
    const fixture = world({ changeCandles: (columns) => ({ ...columns, c: columns.c.slice(1) }) });
    await expect(runAnalysis(req, { fetch: fixture.f })).rejects.toMatchObject({
      status: 503, message: "The candle service returned invalid price history.",
    });
    expect(fixture.calls).toHaveLength(1);
  });
});

describe("guard", () => {
  const r = (headers: Record<string, string>): Request => new Request("http://localhost:3000/api/x", { method: "POST", headers });
  it("accepts same-origin and header-less calls, refuses other origins", () => {
    expect(sameOrigin(r({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true);
    expect(sameOrigin(r({ origin: "https://evil.example", host: "localhost:3000" }))).toBe(false);
    expect(sameOrigin(r({ origin: "null", host: "localhost:3000" }))).toBe(false);
    expect(sameOrigin(r({}))).toBe(true);
    expect(sameOrigin(r({ "sec-fetch-site": "cross-site" }))).toBe(false);
  });
  it("lets only the settings paths through, and never completions", () => {
    expect(allowedProxy("ai/presets", "GET")).toBe(true);
    expect(allowedProxy("ai/providers", "POST")).toBe(true);
    expect(allowedProxy("ai/providers/0123456789abcdef", "PATCH")).toBe(true);
    expect(allowedProxy("ai/providers/0123456789abcdef/test", "POST")).toBe(true);
    expect(allowedProxy("ai/chain", "PUT")).toBe(true);
    expect(allowedProxy("ai/complete", "POST")).toBe(false);
    expect(allowedProxy("ai/providers/../complete", "POST")).toBe(false);
    expect(allowedProxy("ai/providers/0123456789abcdef/test", "GET")).toBe(false);
    expect(allowedProxy("health", "GET")).toBe(false);
    expect(allowedProxy("verdicts", "POST")).toBe(false);
  });
});

describe("book sampler", () => {
  class FakeWs {
    static last: FakeWs | null = null;
    onopen: (() => void) | null = null;
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    closed = false;
    constructor(public url: string) {
      FakeWs.last = this;
    }
    close(): void {
      this.closed = true;
    }
    send(msgs: unknown[]): void {
      this.onopen?.();
      for (const m of msgs) this.onmessage?.({ data: JSON.stringify(m) } as MessageEvent);
    }
  }
  const side = (q: number): [string, string][] => Array.from({ length: 10 }, (_, i) => [String(100 + i), String(q)]);

  it("averages the imbalance over the window and closes the socket", async () => {
    const p = sampleBook("btcusdt", { windowMs: 30, WebSocketImpl: FakeWs as never });
    expect(FakeWs.last?.url).toBe("wss://stream.binance.com:9443/ws/btcusdt@depth10@100ms");
    FakeWs.last?.send([{ bids: side(3), asks: side(1) }, { bids: side(1), asks: side(1) }]);
    const r = await p;
    expect(r?.samples).toBe(2);
    expect(r?.obi).toBeCloseTo((0.5 + 0) / 2, 6);
    expect(FakeWs.last?.closed).toBe(true);
  });
  it("is null when nothing arrives, on errors, and for a bad symbol", async () => {
    expect(await sampleBook("btcusdt", { windowMs: 10, hardTimeoutMs: 30, WebSocketImpl: FakeWs as never })).toBeNull();
    const p = sampleBook("btcusdt", { WebSocketImpl: FakeWs as never });
    FakeWs.last?.onerror?.();
    expect(await p).toBeNull();
    expect(await sampleBook("BTC/USDT; drop", { WebSocketImpl: FakeWs as never })).toBeNull();
  });
});
