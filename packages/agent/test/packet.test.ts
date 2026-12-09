import { enumerateCandidates, type Pivot } from "@insightaxis/ew-engine";
import { computeEngines } from "../src/engines";
import { elliottTool } from "../src/tools";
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

  it("ignores a forming quote and higher bars unavailable at the chart close", async () => {
    const chart = input();
    const context = { timeframe: "1h", bars: series(300, 8) };
    const cutoff = chart.bars.at(-1)!.t + chart.tfMs;
    const visible = context.bars.filter(b => b.t + 3_600_000 <= cutoff);
    const a = await prepare({ ...chart, mtf: [context], lastPrice: 999999 });
    const b = await prepare({ ...chart, mtf: [{ ...context, bars: visible }] });
    expect(a.hash).toBe(b.hash);
    expect(a.ctx.lastPrice).toBe(chart.bars.at(-1)!.c);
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
    expect(packet.signals.some((s) => s.id.startsWith("obi."))).toBe(false);
  });

  it("uses one directional vote for order flow and excludes cross-session CVD comparisons", async () => {
    const bars = series(400, 7, { bv: true });
    const sameDay = await prepare(input({ bars }));
    expect(sameDay.packet.signals.filter((s) => /^(delta|cvd)\./.test(s.id)).map((s) => s.id)).toEqual([expect.stringMatching(/^delta\./)]);
    expect(sameDay.packet.facts.some((f) => f.id === "flow.cvd.change20")).toBe(true);

    const midnight = bars.map((bar) => ({ ...bar, t: bar.t + 1050 * 60_000 }));
    const crossed = await prepare(input({ bars: midnight }));
    expect(crossed.packet.facts.some((f) => f.id === "flow.cvd.change20")).toBe(false);

    const balanced = await prepare(input({ bars: bars.map((bar) => ({ ...bar, bv: bar.v / 2 })) }));
    expect(balanced.packet.signals.some((s) => /^(delta|cvd)\./.test(s.id))).toBe(false);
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
    expect(ok.packet.facts.some((f) => f.id === "deriv.funding")).toBe(true);
    expect(ok.packet.signals.some((s) => s.id.startsWith("funding."))).toBe(false);
    expect(ok.packet.facts.some((f) => f.id === "htf.supertrend")).toBe(true);
  });

  it("Elliott Wave score facts render as a relative score", async () => {
    const { packet } = await prepare(input());
    const scores = packet.facts.filter((f) => f.fmt === "score");
    expect(scores.length).toBeGreaterThan(0);
    for (const f of scores) expect(f.display).toMatch(/^relative score \d\.\d\d$/);
  });

  it("projects wave C in the same direction as wave A after a developing A-B count", async () => {
    const { ctx } = await prepare(input());
    for (const direction of [1, -1]) {
      const c = computeEngines(ctx.bars);
      const pivots: Pivot[] = [0, 10, 4].map((delta, i) => ({
        kind: (i === 1) === (direction === 1) ? "high" : "low",
        index: i * 20, confirmedIndex: i * 20 + 2,
        t: ctx.bars[i*20]!.t, confirmedT: ctx.bars[i*20+2]!.t, price: 100 + direction*delta,
      }));
      const candidates = enumerateCandidates("major", pivots);
      expect(candidates[0]?.waves).toBe("A-B");
      c.ew = { invalidated: {}, snapshots: { major: { degree: "major", pivots, candidates,
        index: 42, t: pivots[2]!.confirmedT } } };
      // A-B alone has only one guideline and falls below the existing fit threshold.
      expect(elliottTool(ctx, c).signals).toHaveLength(0);
      const count = candidates[0]!;
      expect(Math.sign(count.targets[1]!.price - pivots[2]!.price)).toBe(direction);
      // Isolate the direction mapping from the confidence gate.
      c.ew.snapshots.major!.candidates = [{ ...count, score: 1 }];
      const result = elliottTool(ctx, c);
      expect(result.signals.find(s => s.id === "ew.major")?.dir).toBe(direction === 1 ? "bull" : "bear");
    }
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
