import { describe, expect, it } from "vitest";
import { buildChatMessages, checkChatReply, extractJson, PlaceholderStream, UNKNOWN_FACT, type Fact } from "../src";

const fact = (id: string, label: string, display: string, value: number | string = 1): Fact => ({ id, label, value, fmt: "price", display, tool: "t" });
const facts: Fact[] = [
  fact("plan.long.stop", "Long stop", "$64,210.50", 64210.5),
  fact("plan.long.t1", "TP1", "$66,800", 66800),
  fact("scenario.long.weight", "Long scenario weight", "relative weight 62, uncalibrated", 62),
  fact("rsi", "RSI 14", "RSI 14 is 55.2", 55.2),
];
const byId = new Map(facts.map((f) => [f.id, f]));
const ctx = { symbol: "BTC/USDT", venue: "binance", timeframe: "1h", biasLabel: "Long", summary: "Trend up.", facts };

describe("extractJson", () => {
  it("selects the first fenced object and ignores surrounding prose", () => {
    expect(extractJson('ignore {} ```JSON\n{"ok":true}\n``` ignore {}')).toEqual({ ok: true });
  });
  it("handles long whitespace after an unmatched fence", () => {
    expect(extractJson('```' + " ".repeat(100_000) + '{"ok":true}')).toEqual({ ok: true });
  });
});

describe("buildChatMessages", () => {
  it("puts the rules, the verdict and every fact id in the system message", () => {
    const m = buildChatMessages(ctx, [{ role: "user", content: "Where is the stop?" }]);
    expect(m[0]?.role).toBe("system");
    const sys = String(m[0]?.content);
    expect(sys).toContain("Never type a price");
    expect(sys).toContain("not investment advice");
    for (const f of facts) expect(sys).toContain(`[[${f.id}]] ${f.label}: ${f.display}`);
    expect(m[1]).toMatchObject({ role: "user", content: "Where is the stop?" });
  });

  it("keeps the newest 12 turns and trims long ones", () => {
    const hist = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), content: `turn ${i} ${"x".repeat(5000)}` }));
    const m = buildChatMessages(ctx, hist);
    expect(m).toHaveLength(13);
    expect(String(m[1]?.content).startsWith("turn 18")).toBe(true);
    expect(String(m[12]?.content).length).toBeLessThanOrEqual(2000);
  });

  it("does not send anything but facts, labels and the summary (no account or position data exists in the context type)", () => {
    const sys = String(buildChatMessages(ctx, [])[0]?.content);
    expect(sys).not.toMatch(/account|risk %|localStorage/i);
  });
});

describe("PlaceholderStream", () => {
  const run = (chunks: string[]): string => {
    const s = new PlaceholderStream(byId);
    return chunks.map((c) => s.push(c)).join("") + s.flush();
  };

  it("writes the fact's own text where the model named it", () => {
    expect(run(["Stop is [[plan.long.stop]], first target [[plan.long.t1]]."])).toBe("Stop is $64,210.50, first target $66,800.");
  });

  it("is the same however the stream is cut", () => {
    const text = "Stop [[plan.long.stop]] then [[scenario.long.weight]] and [[rsi]].";
    const want = run([text]);
    for (let cut = 1; cut < text.length; cut++) expect(run([text.slice(0, cut), text.slice(cut)])).toBe(want);
    expect(run(text.split(""))).toBe(want);
  });

  it("never lets a half-written placeholder reach the reader", () => {
    const s = new PlaceholderStream(byId);
    expect(s.push("Stop [[plan.lo")).toBe("Stop ");
    expect(s.push("ng.stop]] ok")).toBe("$64,210.50 ok");
  });

  it("shows an unknown fact as unavailable and an unfinished placeholder as written", () => {
    expect(run(["See [[nope.id]]."])).toBe(`See ${UNKNOWN_FACT}.`);
    expect(run(["tail [[plan.lo"])).toBe("tail [[plan.lo");
    expect(run(["a [ b [x] c"])).toBe("a [ b [x] c");
  });

  it("does not hold text back for long when a bracket pair is never closed", () => {
    const s = new PlaceholderStream(byId);
    const out = s.push("[[" + "z".repeat(100)) + s.push(" more");
    expect(out.length).toBeGreaterThan(90);
  });
});

describe("checkChatReply", () => {
  it("accepts a reply that only names facts", () => {
    expect(checkChatReply("The stop is [[plan.long.stop]] and TP1 is [[plan.long.t1]].", facts)).toEqual([]);
  });

  it("flags a number the model typed", () => {
    const r = checkChatReply("The stop is 64,300 below the entry.", facts);
    expect(r.map((i) => i.code)).toEqual(["bare_number"]);
  });

  it("allows numbers the reader typed, and nothing else", () => {
    expect(checkChatReply("If price reaches 70000 the plan changes.", facts, ["What if price hits 70000?"])).toEqual([]);
    expect(checkChatReply("If price reaches 70000 or 71000 it changes.", facts, ["What if price hits 70000?"]).map((i) => i.code)).toEqual(["bare_number"]);
  });

  it("flags a fact that was not provided", () => {
    const r = checkChatReply("See [[plan.short.stop]].", facts);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ code: "unknown_fact" });
    expect(r[0]?.detail).toContain("plan.short.stop");
  });

  it("flags probability wording", () => {
    for (const t of ["There is a high probability of a bounce.", "Good odds here.", "A decent chance it holds."]) {
      expect(checkChatReply(t, facts).map((i) => i.code)).toContain("probability");
    }
    expect(checkChatReply("The weight is [[scenario.long.weight]], uncalibrated.", facts)).toEqual([]);
  });

  it("does not flag labels that contain digits", () => {
    expect(checkChatReply("TP1 is above the stop.", facts)).toEqual([]);
  });
});
