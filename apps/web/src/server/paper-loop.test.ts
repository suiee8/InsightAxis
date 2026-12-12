import { expect, it, vi } from "vitest";
import { drainShadow, runPaperOnce, runShadowOnce } from "./paper-loop";

const claim = { venue: "binance", symbol: "BTC/USDT", timeframe: "4h", lease_id: "a".repeat(32), bar: 1234 };

it("uses exactly one stable verdict ID across catch-up retries", async () => {
  const analyze = vi.fn().mockResolvedValue({});
  let exists = false;
  const finishes: Record<string, unknown>[] = [];
  const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/claim")) return Response.json(claim);
    if (url.includes("/verdicts/")) {
      const status = exists ? 200 : 404;
      exists = true;
      return new Response(null, { status });
    }
    finishes.push(JSON.parse(String(init?.body)));
    return Response.json({ saved: true });
  }) as unknown as typeof fetch;
  await runPaperOnce(f, analyze);
  await runPaperOnce(f, analyze);
  expect(analyze).toHaveBeenCalledTimes(1);
  expect(finishes[0]).toEqual(finishes[1]);
  expect(finishes[0]?.verdict_id).toBe(analyze.mock.calls[0]?.[1].paperVerdictId);
});

it("keeps data-quality failures visible without submitting a verdict receipt", async () => {
  const analyze = vi.fn().mockRejectedValue(new Error("Feed has a candle gap"));
  const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/claim")) return Response.json(claim);
    if (url.includes("/verdicts/")) return new Response(null, { status: 404 });
    expect(JSON.parse(String(init?.body))).toEqual({
      lease_id: claim.lease_id, bar: claim.bar, error: "Feed has a candle gap",
    });
    return Response.json({ saved: true });
  }) as unknown as typeof fetch;
  await runPaperOnce(f, analyze);
});

it("uses the isolated shadow lease and disables normal verdict saves for all four markets", async () => {
  for (const symbol of ["BTC/USDT", "ETH/USDT", "XAU/USDT:USDT", "XAG/USDT:USDT"]) {
    const requests: string[] = [];
    const f = vi.fn(async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      requests.push(path);
      if (path.endsWith("/claim")) return Response.json({ id: "study", lease: "claim", venue: "binance", symbol });
      return Response.json({ recorded: true });
    }) as unknown as typeof fetch;
    const analyze = vi.fn(async (_req, opts) => {
      expect(opts.save).toBe(false);
      expect(opts.paperVerdictId).toBeUndefined();
      await opts.shadow({ asOf: 123, plan: null, packetHash: "packet", confidenceScore: 0, setup: "none" }, {});
    });
    await runShadowOnce(f, analyze as unknown as Parameters<typeof runShadowOnce>[1]);
    expect(analyze).toHaveBeenCalledWith({ venue: "binance", symbol, timeframe: "4h" }, expect.anything());
    expect(requests).toEqual(["/api/v1/learning/shadow/claim", "/api/v1/learning/shadow/finish"]);
  }
});

it("drains a complete four-market burst serially and stops on an empty queue", async () => {
  let running = 0;
  const run = vi.fn(async () => {
    expect(running++).toBe(0);
    await Promise.resolve();
    running--;
    return true;
  });
  await drainShadow(run);
  expect(run).toHaveBeenCalledTimes(4);
  const empty = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await drainShadow(empty);
  expect(empty).toHaveBeenCalledTimes(2);
});
