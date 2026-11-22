import { describe, expect, it } from "vitest";
import { prepare } from "../src";
import { binanceSpot, bybitSpot, input, series, stock } from "./helpers";

const ids = (p: { unavailable: { id: string }[] }): string[] => p.unavailable.map((u) => u.id);

describe("packet", () => {
  it("is deterministic: the same bars give the same hash and facts", async () => {
    const a = await prepare(input());
    const b = await prepare(input());
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.packet.facts.length).toBeGreaterThan(30);
    const c = await prepare(input({ bars: series(400, 8, { bv: true }) }));
    expect(c.hash).not.toBe(a.hash);
  });

  it("has unique fact ids and every signal points at facts that exist", async () => {
    const { packet } = await prepare(input());
    const all = new Set(packet.facts.map((f) => f.id));
    expect(all.size).toBe(packet.facts.length);
    for (const s of packet.signals) for (const f of s.facts) expect(all.has(f), `${s.id} -> ${f}`).toBe(true);
    for (const p of packet.plans) for (const f of [p.entry, p.stop, ...p.targets, ...p.rr]) expect(all.has(f), f).toBe(true);
  });

  it("lists the engines that ran and the tools", async () => {
    const { packet } = await prepare(input());
    const e = packet.enginesUsed.map((x) => x.id);
    for (const id of ["indicators", "patterns", "ew-engine", "tool:snapshot", "tool:elliott_wave", "tool:order_flow", "tool:trade_plans"]) expect(e).toContain(id);
    expect(packet.enginesUsed.every((x) => x.version.length > 0)).toBe(true);
  });

  it("Binance spot with a taker split and a live book: flow facts present, nothing unavailable for flow", async () => {
    const { packet } = await prepare(input({ fetchers: { book: async () => ({ obi: 0.42, bid: 10, ask: 4, levels: 10, samples: 5 }) } }));
    const have = new Set(packet.facts.map((f) => f.id));
    for (const f of ["flow.delta.last", "flow.delta.sum20", "flow.cvd.session", "flow.obi"]) expect(have.has(f), f).toBe(true);
    expect(ids(packet)).not.toContain("volume_delta");
    expect(ids(packet)).not.toContain("cvd");
    expect(ids(packet)).not.toContain("order_book_imbalance");
    expect(packet.signals.some((s) => s.id === "obi.bid")).toBe(true);
  });

  it("anything other than Binance spot marks flow unavailable and emits no flow facts", async () => {
    const cases = [
      input({ instrument: bybitSpot, bars: series(400, 7) }),
      input({ instrument: { ...binanceSpot, marketType: "perp" }, bars: series(400, 7) }),
      input({ instrument: stock, timeframe: "1d", bars: series(400, 7) }),
      // Even if a bar carries bv, a venue other than Binance spot has no book.
      input({ instrument: { ...binanceSpot, venue: "okx" }, fetchers: { book: async () => ({ obi: 0.9, bid: 1, ask: 0, levels: 10, samples: 1 }) } }),
    ];
    for (const c of cases) {
      const { packet } = await prepare(c);
      expect(ids(packet), `${c.instrument.venue} ${c.instrument.marketType}`).toContain("order_book_imbalance");
      expect(packet.facts.some((f) => f.id.startsWith("flow.obi"))).toBe(false);
    }
    const { packet } = await prepare(cases[0] as ReturnType<typeof input>);
    expect(ids(packet)).toEqual(expect.arrayContaining(["volume_delta", "cvd", "order_book_imbalance"]));
    expect(packet.facts.some((f) => f.id.startsWith("flow.delta") || f.id.startsWith("flow.cvd"))).toBe(false);
  });

  it("a Binance spot book that fails to answer is reported unavailable, not guessed", async () => {
    const { packet } = await prepare(input({ fetchers: { book: async () => { throw new Error("socket closed"); } } }));
    expect(ids(packet)).toContain("order_book_imbalance");
    const none = await prepare(input({ fetchers: { book: async () => null } }));
    expect(ids(none.packet)).toContain("order_book_imbalance");
  });

  it("derivatives and macro are unavailable when nothing was fetched", async () => {
    const { packet } = await prepare(input({ instrument: stock, timeframe: "1d" }));
    expect(ids(packet)).toEqual(expect.arrayContaining(["derivatives", "macro", "higher_timeframe"]));
    const ok = await prepare(
      input({
        fetchers: {
          derivatives: async () => ({ funding_rate: 0.0006, open_interest: 1200 }),
          macro: async () => ({ quotes: [{ id: "vix", label: "VIX", last: 18.2, changePct: -1.1, delayed: true }] }),
        },
        htf: { timeframe: "1h", bars: series(300, 3) },
      }),
    );
    expect(ids(ok.packet)).not.toContain("derivatives");
    expect(ids(ok.packet)).not.toContain("macro");
    expect(ids(ok.packet)).not.toContain("higher_timeframe");
    expect(ok.packet.signals.some((s) => s.id === "funding.high")).toBe(true);
    expect(ok.packet.facts.some((f) => f.id === "htf.supertrend")).toBe(true);
  });

  it("Elliott Wave score facts render as a relative score", async () => {
    const { packet } = await prepare(input());
    const scores = packet.facts.filter((f) => f.fmt === "score");
    expect(scores.length).toBeGreaterThan(0);
    for (const f of scores) expect(f.display).toMatch(/^relative score \d\.\d\d$/);
  });

  it("unmodelled flag mirrors the reasons, and low-score is reported", async () => {
    let flagged = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const { packet } = await prepare(input({ bars: series(400, seed, { bv: true }) }));
      expect(packet.flags.unmodelledStructurePossible).toBe(packet.flags.unmodelledReasons.length > 0);
      if (packet.flags.unmodelledStructurePossible) flagged++;
      const f = packet.facts.find((x) => x.id === "ew.unmodelled");
      expect(f?.value).toBe(packet.flags.unmodelledStructurePossible);
    }
    expect(flagged).toBeGreaterThan(0);
  });

  it("refuses to analyse fewer than 120 bars", async () => {
    await expect(prepare(input({ bars: series(60) }))).rejects.toThrow(/at least 120/);
  });
});
