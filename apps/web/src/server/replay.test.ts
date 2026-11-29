import { describe, expect, it } from "vitest";
import { engineFingerprint } from "@insightaxis/agent";
import { runAnalysis } from "./analysis";
import { allowedV1 } from "./guard";
import { parseReplay, runReplay } from "./replay";

const HOUR = 3_600_000;
function columns(n: number, seed: number) {
  let s = seed >>> 0;
  const rnd = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const p = { ts: [] as number[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], v: [] as number[], bv: [] as (number | null)[], is_closed: [] as boolean[] };
  let prev = 100;
  for (let i = 0; i < n; i++) {
    const c = Math.max(1, prev + Math.sin(i / 23) * 0.35 + (rnd() - 0.5) * 1.2);
    p.ts.push(1_700_006_400_000 + i * HOUR);
    p.o.push(prev);
    p.h.push(Math.max(prev, c) + rnd() * 0.4);
    p.l.push(Math.min(prev, c) - rnd() * 0.4);
    p.c.push(c);
    p.v.push(100);
    p.bv.push(50);
    p.is_closed.push(true);
    prev = c;
  }
  return p;
}
const inst = { venue: "binance", symbol: "BTC/USDT", asset_class: "crypto", market_type: "spot", delayed: false, transport: "direct", price_precision: 2 };

describe("replay request", () => {
  it("validates bars, fees and slippage", () => {
    expect(parseReplay({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h" })).toEqual({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h", bars: 400, fee_bps: 10, slippage_bps: 2, mtf_source: "own" });
    expect(parseReplay({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h", mtf_source: "resampled" })).toMatchObject({ mtf_source: "resampled" });
    for (const bad of [{ bars: 100 }, { bars: 9000 }, { fee_bps: -1 }, { slippage_bps: 900 }, { bars: "lots" }, { mtf_source: "guess" }]) {
      expect(typeof parseReplay({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h", ...bad })).toBe("string");
    }
  });

  it("the browser may read runs and stats, never post runs directly", () => {
    expect(allowedV1("replay/runs", "GET")).toBe(true);
    expect(allowedV1("replay/stats", "GET")).toBe(true);
    expect(allowedV1("replay/runs/0123456789abcdef", "GET")).toBe(true);
    expect(allowedV1("ledger/breakdown", "GET")).toBe(true);
    expect(allowedV1("replay/runs", "POST")).toBe(false);
  });
});

describe("runReplay", () => {
  it("decides on every bar from the 120th, sends the fixed engine fingerprint, and never calls a model", async () => {
    const calls: { path: string; tf?: string; limit?: number; body?: Record<string, unknown> }[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const u = new URL(String(input));
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
      calls.push({ path: u.pathname, ...(u.searchParams.get("timeframe") ? { tf: u.searchParams.get("timeframe") as string, limit: Number(u.searchParams.get("limit")) } : {}), ...(body ? { body } : {}) });
      if (u.pathname === "/api/v1/candles") return new Response(JSON.stringify({ instrument: inst, delayed: false, stale: false, columns: columns(400, 3) }));
      if (u.pathname === "/api/v1/replay/runs") return new Response(JSON.stringify({ id: "r1", trades: 3 }), { status: 201 });
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const out = (await runReplay({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h", bars: 400, fee_bps: 10, slippage_bps: 2, mtf_source: "own" }, f, false)) as Record<string, unknown>;
    // The chart bars, then each higher timeframe's own history (1d, 4h), sized to cover the span plus a live window.
    expect(calls.map((c) => c.path)).toEqual(["/api/v1/candles", "/api/v1/candles", "/api/v1/candles", "/api/v1/replay/runs"]);
    expect(calls.slice(0, 3).map((c) => c.tf)).toEqual(["1h", "1d", "4h"]);
    expect(calls[1]?.limit).toBe(Math.ceil((400 * 3_600_000) / 86_400_000) + 300);
    expect(calls[2]?.limit).toBe(Math.ceil(400 / 4) + 300);
    expect(out.mtf_source).toBe("own");
    const sent = calls[3]?.body as { decisions: unknown[]; fingerprint: string; fee_bps: number; decision_code_commit: string; decision_input_sha256: string };
    expect(sent.decision_code_commit).toMatch(/^[0-9a-f]{40}$/);
    expect(sent.decision_input_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sent.decisions).toHaveLength(400 - 119);
    expect(sent.fingerprint).toBe(engineFingerprint("own"));
    expect(sent.fee_bps).toBe(10);
    expect(out.id).toBe("r1");
    expect(calls.some((c) => c.path.includes("/ai/"))).toBe(false);
  }, 120_000);

  it("retries the store request once after a dropped connection, never after an HTTP error", async () => {
    const run = async (fail: "socket" | "http") => {
      let posts = 0;
      const f = (async (input: string | URL | Request): Promise<Response> => {
        const u = new URL(String(input));
        if (u.pathname === "/api/v1/candles") return new Response(JSON.stringify({ instrument: inst, delayed: false, stale: false, columns: columns(300, 4) }));
        posts++;
        if (posts === 1 && fail === "socket") throw new TypeError("fetch failed");
        if (fail === "http") return new Response(JSON.stringify({ detail: "bad" }), { status: 422 });
        return new Response(JSON.stringify({ id: "r2" }), { status: 201 });
      }) as typeof fetch;
      const out = await runReplay({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h", bars: 300, fee_bps: 10, slippage_bps: 2, mtf_source: "own" }, f, false).catch((e: Error) => e);
      return { out, posts };
    };
    const a = await run("socket");
    expect(a.posts).toBe(2);
    expect((a.out as { id: string }).id).toBe("r2");
    const b = await run("http");
    expect(b.posts).toBe(1);
    expect(b.out).toBeInstanceOf(Error);
  }, 120_000);

  it("the resampled comparison mode fetches no higher timeframe and carries its own fingerprint", async () => {
    const paths: string[] = [];
    let fp = "";
    const f = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const u = new URL(String(input));
      paths.push(`${u.pathname}${u.searchParams.get("timeframe") ?? ""}`);
      if (u.pathname === "/api/v1/replay/runs") {
        fp = (JSON.parse(String(init?.body)) as { fingerprint: string }).fingerprint;
        return new Response(JSON.stringify({ id: "r3" }), { status: 201 });
      }
      return new Response(JSON.stringify({ instrument: inst, delayed: false, stale: false, columns: columns(300, 5) }));
    }) as typeof fetch;
    await runReplay({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h", bars: 300, fee_bps: 10, slippage_bps: 2, mtf_source: "resampled" }, f, false);
    expect(paths).toEqual(["/api/v1/candles1h", "/api/v1/replay/runs"]);
    expect(fp).toBe(engineFingerprint("resampled"));
    expect(fp).not.toBe(engineFingerprint("own"));
  }, 120_000);

  it("test_phase11_job_refuses_holdout_candles_before_any_engine_store_call", async () => {
    const paths: string[] = [];
    const f = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      expect(url.searchParams.get("pre_holdout")).toBe("true");
      const held = columns(400, 1);
      held.ts = held.ts.map((_, i) => Date.UTC(2025, 2, 10) + i * HOUR);
      return Response.json({ instrument: inst, stale: false, receipt_sha256: "a".repeat(64), columns: held });
    }) as typeof fetch;
    await expect(runReplay({ venue: "binance", symbol: "BTC/USDT", timeframe: "4h", bars: 400, fee_bps: 10, slippage_bps: 2, mtf_source: "own" }, f)).rejects.toThrow(/crossed the pre-holdout boundary/);
    expect(paths).toEqual(["/api/v1/candles"]);
  });

  it("refuses too little history", async () => {
    const f = (async () => new Response(JSON.stringify({ instrument: inst, delayed: false, stale: false, columns: columns(150, 1) }))) as unknown as typeof fetch;
    await expect(runReplay({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h", bars: 400, fee_bps: 10, slippage_bps: 2, mtf_source: "own" }, f, false)).rejects.toThrow(/at least 300/);
  });
});

describe("replay stats on a verdict", () => {
  it("are attached with whether the engine matches, and an unreadable replay is said plainly", async () => {
    const make = (stats: unknown) =>
      (async (input: string | URL | Request): Promise<Response> => {
        const u = new URL(String(input));
        if (u.pathname === "/api/v1/candles") return new Response(JSON.stringify({ instrument: inst, delayed: false, stale: false, columns: columns(300, 2) }));
        if (u.pathname === "/api/v1/evidence/stats/replay-breakdown") return stats === null ? new Response("{}", { status: 500 }) : new Response(JSON.stringify(stats));
        return new Response(JSON.stringify({ detail: "no" }), { status: 404 });
      }) as typeof fetch;
    const req = { venue: "binance", symbol: "BTC/USDT", timeframe: "1h" as const };
    const a = await runAnalysis(req, { fetch: make({ available: true, fingerprint: engineFingerprint(), out: {}, in: {} }), sample: async () => null, save: false, llm: null });
    expect(a.replayStats).toMatchObject({ available: true, engineMatches: true });
    const b = await runAnalysis(req, { fetch: make({ available: true, fingerprint: "0000000000000000" }), sample: async () => null, save: false, llm: null });
    expect(b.replayStats).toMatchObject({ engineMatches: false });
    const c = await runAnalysis(req, { fetch: make(null), sample: async () => null, save: false, llm: null });
    expect(c.replayStats).toEqual({ available: false, reason: "replay statistics could not be read" });
  });
});
