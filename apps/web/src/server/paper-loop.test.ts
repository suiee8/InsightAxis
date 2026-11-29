import { expect, it, vi } from "vitest";
import { runPaperOnce } from "./paper-loop";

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
