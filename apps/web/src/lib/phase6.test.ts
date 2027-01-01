import { describe, expect, it } from "vitest";
import { currentRead, explanation } from "./phase6";

describe("frozen Phase 6 evidence", () => {
  const request = { venue:"binance", symbol:"BTC/USDT", timeframe:"1h" };
  const last = { t:0, c:123 };
  it("exposes only abstention for a fresh close", () => {
    const result = currentRead(request,[last],3600000,3600001);
    expect(result.verdict).toBe("No call");
    expect(result.plan).toBeNull();
    expect(result.summary).toContain("0 of 16");
    expect(Object.keys(result)).not.toContain("confidence");
  });
  it("withholds verdict on future, missing, discontinuous and stale bars", () => {
    for (const bars of [[], [last], [{...last,t:14400000}], [last,{...last,t:7200000}]]) {
      expect(() => currentRead(request,bars,3600000,10800000)).toThrow();
    }
    expect(() => currentRead(request,[last],3600000,1000)).toThrow();
  });
  it.each(["BUY","short","70% probability","target 45000","confidence high","gates\nUP","__proto__", {topic:"costs",bias:"down"}])("rejects generated output %j", input => {
    expect(() => explanation(input)).toThrow();
  });
  it("accepts only engine explanations", () => expect(explanation("costs")).toContain("12 basis points"));
});
