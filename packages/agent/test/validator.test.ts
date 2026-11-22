import { beforeAll, describe, expect, it } from "vitest";
import { prepare, validate, type ModelOutput, type Packet } from "../src";
import { bybitSpot, input, series } from "./helpers";

let flow: Packet; // Binance spot, nothing unavailable for flow
let noflow: Packet; // Bybit: volume delta, CVD and order book unavailable
let validLong: Packet;

const good = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  bias: "neutral",
  plan_id: null,
  summary: "Price is [[price.last]] and the evidence is mixed.",
  reasons: ["RSI 14 reads [[rsi14]]."],
  risks: ["A close beyond [[lvl.sup1]] would change the picture."],
  ...over,
});

const codes = (raw: unknown, p: Packet, delivered?: Set<string>): string[] => [...new Set(validate(raw, p, delivered).issues.map((i) => i.code))];

/** The same packet with the flags the test needs. The validator only reads the packet, so overriding it is a fair way to test one rule. */
const withFlags = (p: Packet, unmodelled: boolean): Packet => ({ ...p, flags: { ...p.flags, unmodelledStructurePossible: unmodelled } });

beforeAll(async () => {
  flow = (await prepare(input({ fetchers: { book: async () => ({ obi: 0.4, bid: 9, ask: 3, levels: 10, samples: 4 }) } }))).packet;
  noflow = (await prepare(input({ instrument: bybitSpot, bars: series(400, 7) }))).packet;
  validLong = { ...flow, evidence: { ...flow.evidence, balance: 0.5 }, plans: flow.plans.map((p) => ({ ...p, valid: true })), flags: { ...flow.flags, unmodelledStructurePossible: false } };
});

describe("validator: accepts", () => {
  it("a neutral answer built from placeholders and indicator names", () => {
    expect(codes(good(), withFlags(flow, false))).toEqual([]);
  });
  it("timeframes, wave labels and indicator names with digits", () => {
    const t = "The 4h view and the 15m chart agree; waves 1-2-3 and wave 4 are in, and Supertrend 10 3 plus MACD 12 26 9 and Bollinger 20 2 are up.";
    expect(codes(good({ summary: t }), withFlags(flow, false))).toEqual([]);
  });
  it("a long answer with a valid plan", () => {
    expect(codes(good({ bias: "long", plan_id: "long", summary: "Long from [[plan.long.entry]], stop [[plan.long.stop]], target [[plan.long.t1]]." }), validLong)).toEqual([]);
  });
});

describe("validator: rejects", () => {
  const p = (): Packet => withFlags(flow, false);

  it("numbers written by hand", () => {
    for (const t of ["Price is 106.48 now.", "RSI is 55.", "A move of 2% is likely.", "Stop at $105.", "About 3 percent away."]) {
      expect(codes(good({ summary: t }), p()), t).toContain("bare_number");
    }
  });
  it("unknown fact ids", () => {
    expect(codes(good({ summary: "Price [[price.nope]]." }), p())).toContain("unknown_fact");
  });
  it("probability words, and 'score' without 'relative'", () => {
    for (const t of ["The probability is high.", "Good odds here.", "A strong chance of a bounce.", "It is probably up."]) expect(codes(good({ summary: t }), p()), t).toContain("probability_word");
    expect(codes(good({ summary: "The score is strong." }), p())).toContain("score_wording");
    expect(codes(good({ summary: "The relative score is modest." }), p())).toEqual([]);
    expect(codes(good({ summary: "The wave count has a [[ew.major.score]]." }), p())).toEqual([]);
  });
  it("promises", () => {
    expect(codes(good({ summary: "This is risk-free." }), p())).toContain("overclaim");
  });
  it("unknown keys, bad shapes, bad bias", () => {
    expect(codes(good({ confidence: "high" }), p())).toContain("unknown_key");
    expect(codes("text", p())).toContain("shape");
    expect(codes(good({ bias: "bullish" }), p())).toContain("bias");
    expect(codes(good({ reasons: "x" }), p())).toContain("reasons");
    expect(codes(good({ summary: "" }), p())).toContain("summary");
  });
  it("bias and plan that disagree, unknown plans, invalid plans", () => {
    expect(codes(good({ bias: "long", plan_id: null }), p())).toContain("bias_plan_mismatch");
    expect(codes(good({ bias: "neutral", plan_id: "long" }), p())).toContain("bias_plan_mismatch");
    expect(codes(good({ bias: "long", plan_id: "short" }), p())).toContain("bias_plan_mismatch");
    const bad: Packet = { ...validLong, plans: validLong.plans.map((x) => ({ ...x, valid: false })) };
    expect(codes(good({ bias: "long", plan_id: "long" }), bad)).toContain("plan_invalid");
    expect(codes(good({ bias: "long", plan_id: "long" }), { ...validLong, plans: [] })).toContain("plan_unknown");
  });
  it("a side the evidence contradicts", () => {
    const bearish: Packet = { ...validLong, evidence: { ...validLong.evidence, balance: -0.6 } };
    expect(codes(good({ bias: "long", plan_id: "long" }), bearish)).toContain("against_evidence");
    expect(codes(good({ bias: "short", plan_id: "short" }), validLong)).toContain("against_evidence");
  });
});

describe("validator: unmodelled structure", () => {
  it("requires the acknowledgement and the words when the packet carries the flag", () => {
    const f = withFlags(flow, true);
    const c = codes(good(), f);
    expect(c).toContain("unmodelled_ack");
    expect(c).toContain("unmodelled_text");
    const ok = good({ acknowledges_unmodelled_structure: true, summary: "Price is [[price.last]]. The wave structure may be a diagonal the engine does not model." });
    expect(codes(ok, f)).toEqual([]);
    expect(codes(good({ acknowledges_unmodelled_structure: true }), f)).toContain("unmodelled_text");
    expect(codes(good({ summary: "A triangle may be forming, which is not modelled." }), f)).toContain("unmodelled_ack");
  });
  it("does not demand it when the flag is off", () => {
    expect(codes(good(), withFlags(flow, false))).toEqual([]);
  });
});

describe("validator: unavailable inputs", () => {
  const claims = [
    "CVD is rising.",
    "Cumulative volume delta confirms the move.",
    "Volume delta is positive.",
    "Taker buying is strong.",
    "Order-book imbalance favours bids.",
    "The order book is bid-heavy.",
  ];
  it("rejects claims about CVD, volume delta and order-book imbalance when the packet marks them unavailable", () => {
    expect(noflow.unavailable.map((u) => u.id)).toEqual(expect.arrayContaining(["volume_delta", "cvd", "order_book_imbalance"]));
    for (const t of claims) {
      const c = codes(good({ summary: t }), withFlags(noflow, false));
      expect(c, t).toContain("unavailable_claim");
      expect(codes(good({ reasons: [t] }), withFlags(noflow, false)), `reasons: ${t}`).toContain("unavailable_claim");
      expect(codes(good({ risks: [t] }), withFlags(noflow, false)), `risks: ${t}`).toContain("unavailable_claim");
    }
  });
  it("lets the text say that something is unavailable", () => {
    for (const t of ["CVD is unavailable on this venue.", "There is no order-book data here.", "Volume delta cannot be read on this feed.", "Without CVD, flow is not part of this view."]) {
      expect(codes(good({ summary: t }), withFlags(noflow, false)), t).toEqual([]);
    }
  });
  it("allows the same claims when the packet has the data", () => {
    expect(flow.unavailable.map((u) => u.id)).not.toContain("cvd");
    for (const t of claims) expect(codes(good({ summary: t }), withFlags(flow, false)), t).toEqual([]);
  });
  it("applies the same rule to derivatives, macro and the higher timeframe", () => {
    const p = withFlags(flow, false);
    expect(p.unavailable.map((u) => u.id)).toEqual(expect.arrayContaining(["derivatives", "macro", "higher_timeframe"]));
    for (const t of ["Funding is elevated.", "Open interest is growing.", "VIX is falling.", "The higher timeframe is bullish."]) expect(codes(good({ summary: t }), p), t).toContain("unavailable_claim");
  });
});

describe("validator: tool-calling mode", () => {
  it("only accepts facts a tool returned", () => {
    const delivered = new Set(["price.last", "rsi14", "lvl.sup1"]);
    expect(codes(good(), withFlags(flow, false), delivered)).toEqual([]);
    expect(codes(good({ summary: "ATR is [[atr.14]]." }), withFlags(flow, false), delivered)).toContain("fact_not_delivered");
  });
  it("needs get_trade_plans before a plan is chosen", () => {
    const delivered = new Set(["price.last", "rsi14"]);
    const raw = good({ bias: "long", plan_id: "long", summary: "Long.", reasons: [], risks: [] });
    expect(codes(raw, validLong, delivered)).toContain("plan_not_delivered");
    expect(codes(raw, validLong, new Set([...delivered, "plan.long.entry"]))).toEqual([]);
  });
});
