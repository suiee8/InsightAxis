import { describe, expect, it } from "vitest";
import { runAlertsOnce } from "./alert-loop";
import { allowedV1 } from "./guard";

function payload(n: number, last: number) {
  const p = { ts: [] as number[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], v: [] as number[], bv: [] as (number | null)[], is_closed: [] as boolean[] };
  let prev = 100;
  for (let i = 0; i < n; i++) {
    const c = i === n - 1 ? last : 100 + Math.sin(i / 7) * 3 + i * 0.01;
    p.ts.push(i * 60_000);
    p.o.push(prev);
    p.h.push(Math.max(prev, c) + 0.2);
    p.l.push(Math.min(prev, c) - 0.2);
    p.c.push(c);
    p.v.push(10);
    p.bv.push(null);
    p.is_closed.push(i !== n - 1);
    prev = c;
  }
  return p;
}

interface Rule {
  id: string;
  kind: string;
  venue: string;
  symbol: string;
  timeframe: string;
  params: Record<string, unknown>;
  state: Record<string, unknown>;
  label: string;
  repeat: string;
}

function world(rules: Rule[], opts: { lastBySymbol?: Record<string, number>; failSymbol?: string; stale?: boolean } = {}) {
  const calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const u = new URL(url);
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ url, method: init?.method ?? "GET", body });
    const json = (o: unknown, status = 200): Response => new Response(JSON.stringify(o), { status });
    if (u.pathname === "/api/v1/alerts/rules") return json({ rules });
    if (u.pathname === "/api/v1/candles") {
      const sym = u.searchParams.get("symbol") ?? "";
      if (sym === opts.failSymbol) return json({ detail: "down" }, 502);
      return json({
        instrument: { venue: "binance", symbol: sym, asset_class: "crypto", market_type: "spot", delayed: false, transport: "direct", price_precision: 2 },
        delayed: false,
        stale: opts.stale ?? false,
        columns: payload(300, opts.lastBySymbol?.[sym] ?? 100),
      });
    }
    if (u.pathname === "/api/v1/alerts/fired" || u.pathname.endsWith("/state")) return json({ ok: true });
    return json({ detail: "no" }, 404);
  }) as typeof fetch;
  return { f, calls };
}

const rule = (id: string, symbol: string, level: number, state: Record<string, unknown> = {}): Rule => ({
  id, kind: "price", venue: "binance", symbol, timeframe: "1m", params: { op: "above", level }, state, label: id, repeat: "once",
});

describe("alert loop", () => {
  it("reports a rule that fires, with its new state, and saves state for the rules that did not", async () => {
    const w = world([rule("aaaaaaaa", "BTC/USDT", 150), rule("bbbbbbbb", "BTC/USDT", 500)], { lastBySymbol: { "BTC/USDT": 160 } });
    const out = await runAlertsOnce(w.f);
    expect(out).toEqual({ rules: 2, fired: 1, errors: 0 });
    const fired = w.calls.find((c) => c.url.endsWith("/alerts/fired"));
    expect(fired?.body).toMatchObject({ rule_id: "aaaaaaaa", price: 160, state: { holds: true } });
    expect(String(fired?.body?.title)).toMatch(/reached 150\.00/);
    const saved = w.calls.find((c) => c.url.endsWith("/rules/bbbbbbbb/state"));
    expect(saved?.method).toBe("PUT");
    expect(saved?.body).toEqual({ state: { holds: false } });
  });

  it("fetches one set of candles per market, not per rule", async () => {
    const w = world([rule("aaaaaaaa", "BTC/USDT", 150), rule("bbbbbbbb", "BTC/USDT", 500), rule("cccccccc", "ETH/USDT", 500)]);
    await runAlertsOnce(w.f);
    expect(w.calls.filter((c) => c.url.includes("/candles"))).toHaveLength(2);
  });

  it("a market that cannot be read is skipped and changes nothing, and the others still run", async () => {
    const w = world([rule("aaaaaaaa", "BAD/USDT", 1), rule("bbbbbbbb", "ETH/USDT", 90)], { failSymbol: "BAD/USDT" });
    const out = await runAlertsOnce(w.f);
    expect(out.errors).toBe(1);
    expect(out.fired).toBe(1);
    expect(w.calls.some((c) => c.url.includes("aaaaaaaa"))).toBe(false);
  });

  it("stale candles are not used", async () => {
    const w = world([rule("aaaaaaaa", "BTC/USDT", 1)], { stale: true });
    const out = await runAlertsOnce(w.f);
    expect(out).toEqual({ rules: 1, fired: 0, errors: 1 });
    expect(w.calls.some((c) => c.url.endsWith("/alerts/fired"))).toBe(false);
  });

  it("does not re-fire a level that is still crossed", async () => {
    const w = world([rule("aaaaaaaa", "BTC/USDT", 150, { holds: true })], { lastBySymbol: { "BTC/USDT": 160 } });
    expect((await runAlertsOnce(w.f)).fired).toBe(0);
  });
});

describe("v1 proxy allow-list", () => {
  it("lets the pages reach ledger, backtest and alert routes", () => {
    for (const [p, m] of [["ledger", "GET"], ["ledger/calibration", "GET"], ["ledger/resolve", "POST"], ["backtest", "POST"], ["backtest/strategies", "GET"], ["alerts/rules", "POST"], ["alerts/rules/0123456789abcdef", "DELETE"], ["alerts/push/subscribe", "POST"], ["alerts/events", "GET"], ["alerts/test", "POST"]] as const) {
      expect(allowedV1(p, m), `${m} ${p}`).toBe(true);
    }
  });
  it("keeps the evaluator-only routes and everything else out", () => {
    for (const [p, m] of [["alerts/fired", "POST"], ["alerts/rules/0123456789abcdef/state", "PUT"], ["ai/complete", "POST"], ["alerts/rules", "PUT"], ["ledger", "POST"], ["candles", "POST"], ["alerts/rules/../fired", "POST"]] as const) {
      expect(allowedV1(p, m), `${m} ${p}`).toBe(false);
    }
  });
});
