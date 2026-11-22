import { describe, expect, it } from "vitest";
import { SseParser, sseEncode } from "./sse";

describe("SseParser", () => {
  it("parses events however the bytes are cut", () => {
    const text = sseEncode("delta", { text: "a" }) + sseEncode("done", { usage: { in: 1, out: 2 } }) + "event: x\r\ndata: y\r\n\r\n";
    const want = [
      { event: "delta", data: '{"text":"a"}' },
      { event: "done", data: '{"usage":{"in":1,"out":2}}' },
      { event: "x", data: "y" },
    ];
    for (let cut = 0; cut <= text.length; cut++) {
      const p = new SseParser();
      expect([...p.push(text.slice(0, cut)), ...p.push(text.slice(cut))]).toEqual(want);
    }
  });

  it("keeps an incomplete event until it is finished and joins multi-line data", () => {
    const p = new SseParser();
    expect(p.push("event: a\ndata: one\ndata: two")).toEqual([]);
    expect(p.push("\n\n")).toEqual([{ event: "a", data: "one\ntwo" }]);
  });

  it("ignores comments and events without data", () => {
    expect(new SseParser().push(": keep-alive\n\nevent: e\n\n")).toEqual([]);
  });
});