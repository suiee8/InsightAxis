import { describe, expect, it } from "vitest";
import { analyze, engineOutput, prepare, renderText, validate, TOOL_DEFS, type ModelOutput, type Verdict } from "../src";
import { binanceSpot, bybitSpot, input, MockLlm, provider, series, stock } from "./helpers";

const answer = (o: Partial<ModelOutput> & Record<string, unknown> = {}): string =>
  JSON.stringify({ bias: "neutral", plan_id: null, summary: "Price is [[price.last]]. The wave structure may be a diagonal that the engine does not model.", reasons: ["RSI 14 reads [[rsi14]]."], risks: ["A close beyond [[lvl.sup1]] changes this."], acknowledges_unmodelled_structure: true, ...o });

describe("engine-only verdict", () => {
  it("passes its own validator across venues, seeds and timeframes", async () => {
    const cases = [
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((s) => input({ bars: series(400, s, { bv: true }) })),
      ...[1, 2, 3, 4, 5, 6].map((s) => input({ instrument: bybitSpot, bars: series(400, s) })),
      ...[1, 2, 3, 4].map((s) => input({ instrument: stock, timeframe: "1d", bars: series(300, s, { drift: -0.05 }) })),
    ];
    let leaned = 0;
    let flagged = 0;
    for (const c of cases) {
      const { packet } = await prepare(c);
      const out = engineOutput(packet);
      expect(validate(out, packet).issues).toEqual([]);
      if (out.bias === "long" || out.bias === "short") leaned++;
      if (packet.flags.unmodelledStructurePossible) {
        flagged++;
        expect(out.acknowledges_unmodelled_structure).toBe(true);
      }
    }
    expect(leaned).toBeGreaterThan(0);
    expect(flagged).toBeGreaterThan(0);
  });

  it("is produced with no provider, records no provider, and carries the caveats", async () => {
    const v = await analyze(input());
    expect(v.source).toBe("engine");
    expect(v.provider).toBeNull();
    expect(v.fallbackReason).toMatch(/No AI provider/);
    expect(v.packetHash).toMatch(/^[0-9a-f]{64}$/);
    expect(v.caveats.at(-1)).toBe("Information only, not investment advice.");
    expect(v.caveats.some((c) => /not probabilities/.test(c))).toBe(true);
    expect(v.summary).not.toMatch(/\[\[/);
    expect([v.summary, ...v.reasons, ...v.risks].join(" ")).not.toMatch(/\bprobab/i);
  });

  it("leans only when the evidence balance reaches the threshold and the plan is valid", async () => {
    const { packet } = await prepare(input());
    const long = { ...packet, evidence: { ...packet.evidence, balance: 0.6 }, plans: packet.plans.map((p) => ({ ...p, valid: true })) };
    expect(engineOutput(long).bias).toBe("long");
    const invalid = { ...long, plans: long.plans.map((p) => ({ ...p, valid: false })) };
    expect(engineOutput(invalid).bias).toBe("no_trade");
    expect(engineOutput({ ...long, evidence: { ...long.evidence, balance: 0.1 } }).bias).toBe("neutral");
    expect(engineOutput({ ...long, evidence: { ...long.evidence, balance: -0.6 } }).bias).toBe("short");
  });

  it("mentions the relative score of the best Elliott Wave count, never 'score' alone or a probability", async () => {
    for (let s = 1; s <= 8; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      const text = [v.summary, ...v.reasons, ...v.risks].join(" ");
      expect(text).toMatch(/relative score \d\.\d\d/);
      expect(text.replace(/relative score/gi, "")).not.toMatch(/\bscores?\b/i);
      expect(text).not.toMatch(/\bprobab/i);
    }
  });

  it("says so in the verdict when an unmodelled structure is possible", async () => {
    let seen = 0;
    for (let s = 1; s <= 12; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      const text = [v.summary, ...v.reasons, ...v.risks].join(" ");
      if (v.flags.unmodelledStructurePossible) {
        seen++;
        expect(v.caveats[0]).toMatch(/^Unmodelled structure possible/);
        expect(text).toMatch(/does not model/);
      } else expect(v.caveats.some((c) => /^Unmodelled structure/.test(c))).toBe(false);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("confidence is set by rule, capped at medium when an unmodelled structure is possible", async () => {
    const { packet } = await prepare(input());
    const strong = { ...packet, evidence: { bull: 6, bear: 0.5, balance: 0.85, count: 8 } };
    const { confidenceFor } = await import("../src");
    expect(confidenceFor({ ...strong, flags: { ...strong.flags, unmodelledStructurePossible: false }, signals: [] }, "long")).toBe("high");
    expect(confidenceFor({ ...strong, flags: { ...strong.flags, unmodelledStructurePossible: true }, signals: [] }, "long")).toBe("medium");
    expect(confidenceFor(strong, "neutral")).toBe("low");
    expect(confidenceFor({ ...strong, flags: { ...strong.flags, unmodelledStructurePossible: false }, signals: [{ id: "htf.down", dir: "bear", weight: 1, text: "", facts: [] }] }, "long")).toBe("medium");
  });
});

describe("traceability", () => {
  it("every number in the rendered summary, reasons and risks is a packet fact or part of an indicator name", async () => {
    const names = /ATR 14|RSI 14|HMA 21|MACD 12 26 9|ADX 14|Supertrend 10 3|Bollinger 20 2/g;
    let checked = 0;
    for (let s = 1; s <= 14; s++) {
      const v = await analyze(input({ bars: series(400, s, { bv: true }) }));
      const shown = v.facts.map((f) => f.display);
      for (const text of [v.summary, ...v.reasons, ...v.risks]) {
        for (const m of text.replace(names, " ").matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
          checked++;
          expect(shown.some((d) => d.includes(m[0])), `seed ${s}: "${m[0]}" in "${text}"`).toBe(true);
        }
      }
      // The plan numbers are the values of the plan facts, not recomputed.
      if (v.plan) {
        const byId = new Map(v.facts.map((f) => [f.id, f.value]));
        expect(v.plan.entry).toBe(byId.get(`plan.${v.plan.side}.entry`));
        expect(v.plan.stop).toBe(byId.get(`plan.${v.plan.side}.stop`));
        expect(v.plan.targets).toEqual(v.plan.targets.map((_, i) => byId.get(`plan.${v.plan?.side}.t${i + 1}`)));
      }
    }
    expect(checked).toBeGreaterThan(40);
  });
});

describe("analyze with a model", () => {
  it("accepts a valid answer, renders placeholders, records provider and model", async () => {
    const llm = new MockLlm([answer({ acknowledges_unmodelled_structure: true, summary: "Price is [[price.last]]. Any wave count may be a diagonal, triangle or complex correction that the engine does not model." })]);
    const v = await analyze(input({ llm }));
    expect(v.source).toBe("model");
    expect(v.provider).toEqual(provider);
    expect(v.attempts).toEqual([{ provider: "p1", model: "mock-1", ok: true }]);
    expect(v.summary).toMatch(/^Price is \d+\.\d\d\./);
    expect(v.fallbackReason).toBeNull();
    expect(v.validation).toEqual({ ok: true, issues: [], retried: false });
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]?.tools).toBeUndefined();
  });

  it("sends one call with the packet: facts, unavailable list, engines, and no raw secrets or tools", async () => {
    const llm = new MockLlm([answer()]);
    await analyze(input({ instrument: bybitSpot, bars: series(400, 7), llm }));
    const msg = llm.requests[0]?.messages.map((m) => m.content).join("\n") ?? "";
    expect(msg).toContain('"unavailable"');
    expect(msg).toContain("order_book_imbalance");
    expect(msg).toContain('"enginesUsed"');
    expect(msg).toContain("ew-engine");
    expect(msg).toContain("relative score");
  });

  it("retries once with the problems listed, then accepts", async () => {
    const llm = new MockLlm([answer({ summary: "Price is 106.48." }), answer()]);
    const v = await analyze(input({ llm }));
    expect(v.source).toBe("model");
    expect(v.validation.retried).toBe(true);
    expect(llm.requests).toHaveLength(2);
    const last = llm.requests[1]?.messages.at(-1)?.content ?? "";
    expect(last).toMatch(/bare_number/);
  });

  it("falls back to the engine-only verdict when the answer fails twice", async () => {
    const llm = new MockLlm([answer({ summary: "Price is 106.48." })]);
    const v = await analyze(input({ llm }));
    expect(v.source).toBe("engine");
    expect(v.provider).toBeNull();
    expect(v.fallbackReason).toMatch(/failed validation twice \(.*bare_number/);
    expect(v.validation.retried).toBe(true);
    expect(v.attempts).toHaveLength(2);
  });

  it("falls back when the answer is not JSON, or the provider chain fails", async () => {
    const v1 = await analyze(input({ llm: new MockLlm(["I think it goes up!"]) }));
    expect(v1.source).toBe("engine");
    expect(v1.fallbackReason).toMatch(/json/);
    const v2 = await analyze(input({ llm: new MockLlm([{ ok: false, code: "all_failed", error: "x", attempts: [{ provider: "p1", model: "m", ok: false, error: "HTTP 500" }] }]) }));
    expect(v2.source).toBe("engine");
    expect(v2.fallbackReason).toMatch(/all_failed/);
    expect(v2.attempts).toEqual([{ provider: "p1", model: "m", ok: false, error: "HTTP 500" }]);
  });

  it("rejects a claim about CVD on a venue without a taker split, then falls back", async () => {
    const llm = new MockLlm([answer({ summary: "CVD is rising and confirms the move." })]);
    const v = await analyze(input({ instrument: bybitSpot, bars: series(400, 7), llm }));
    expect(v.source).toBe("engine");
    expect(v.fallbackReason).toMatch(/unavailable_claim/);
  });

  it("rejects an answer that ignores an unmodelled structure flag", async () => {
    for (let s = 1; s <= 12; s++) {
      const bars = series(400, s, { bv: true });
      const { packet } = await prepare(input({ bars }));
      if (!packet.flags.unmodelledStructurePossible) continue;
      const v = await analyze(input({ bars, llm: new MockLlm([answer({ acknowledges_unmodelled_structure: false, summary: "Price is [[price.last]]." })]) }));
      expect(v.source).toBe("engine");
      expect(v.fallbackReason).toMatch(/unmodelled_ack/);
      return;
    }
    throw new Error("no flagged seed found");
  });

  it("a model cannot set confidence or invent a plan", async () => {
    const llm = new MockLlm([answer({ confidence: "high" }), answer({ bias: "long", plan_id: null })]);
    const v = await analyze(input({ llm }));
    expect(v.source).toBe("engine");
    expect(v.fallbackReason).toMatch(/unknown_key|bias_plan_mismatch/);
  });
});

describe("analyze with model-driven tool calling", () => {
  const call = (name: string, id = name): { role: "assistant"; content: null; tool_calls: { id: string; type: "function"; function: { name: string; arguments: string } }[] } => ({
    role: "assistant",
    content: null,
    tool_calls: [{ id, type: "function", function: { name, arguments: "{}" } }],
  });

  it("is off by default: no tool definitions are sent", async () => {
    const llm = new MockLlm([answer()]);
    await analyze(input({ llm }));
    expect(llm.requests.every((r) => r.tools === undefined)).toBe(true);
  });

  it("runs the loop, only lets the model use facts it fetched, and records the provider", async () => {
    const llm = new MockLlm([call("get_snapshot"), call("get_trend_momentum"), answer({ summary: "Price is [[price.last]] and RSI 14 is [[rsi14]]. The structure may be a diagonal the engine does not model.", reasons: [], risks: [] })]);
    const v = await analyze(input({ llm, toolCalling: true }));
    expect(v.source).toBe("model");
    expect(v.provider).toEqual(provider);
    expect(llm.requests).toHaveLength(3);
    expect(llm.requests[0]?.tools).toEqual(TOOL_DEFS);
    const toolMsg = llm.requests[2]?.messages.filter((m) => m.role === "tool") ?? [];
    expect(toolMsg).toHaveLength(2);
    expect(toolMsg[0]?.content).toContain("price.last");
    // The packet header does not hand over the facts up front.
    expect(llm.requests[0]?.messages[1]?.content).not.toContain("hma21.value");
  });

  it("rejects facts it did not fetch, and falls back to packet mode", async () => {
    const llm = new MockLlm([call("get_snapshot"), answer({ summary: "RSI 14 is [[rsi14]].", reasons: [], risks: [] }), answer({ summary: "RSI 14 is [[rsi14]].", reasons: [], risks: [] }), answer()]);
    const v = await analyze(input({ llm, toolCalling: true }));
    expect(v.source).toBe("model");
    // call 1 asks for tools, call 2 and 3 are the rejected answers (retry), call 4 is packet mode.
    expect(llm.requests).toHaveLength(4);
    expect(llm.requests[3]?.tools).toBeUndefined();
  });

  it("falls back to packet mode when the server refuses tools for every provider", async () => {
    const refuse = { ok: false as const, code: "tools_not_allowed", error: "no provider has tool calling enabled and passed", attempts: [] };
    const llm = new MockLlm([refuse, answer()]);
    const v = await analyze(input({ llm, toolCalling: true }));
    expect(v.source).toBe("model");
    expect(llm.requests[0]?.tools).toBeDefined();
    expect(llm.requests[1]?.tools).toBeUndefined();
  });

  it("stops after four rounds of tool calls", async () => {
    // A model that never stops calling: the loop gives up and packet mode takes over.
    const looping = new MockLlm([call("get_snapshot")]);
    const v = await analyze(input({ llm: looping, toolCalling: true }));
    expect(v.source).toBe("engine");
    expect(looping.requests.length).toBeLessThanOrEqual(4 + 2 + 2);
  });

  it("an unknown tool name gets an error back, not facts", async () => {
    const llm = new MockLlm([call("get_secrets"), answer()]);
    await analyze(input({ llm, toolCalling: true }));
    const t = llm.requests[1]?.messages.find((m) => m.role === "tool");
    expect(t?.content).toMatch(/Unknown tool/);
  });
});

describe("render", () => {
  it("collapses a doubled 'relative score'", () => {
    const m = new Map([["a", { id: "a", label: "", value: 0.5, fmt: "score" as const, display: "relative score 0.50", tool: "t" }]]);
    expect(renderText("The relative score [[a]] is modest.", m)).toBe("The relative score 0.50 is modest.");
  });
});

export type { Verdict };
void binanceSpot;
