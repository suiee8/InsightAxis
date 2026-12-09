import { createHash } from "node:crypto";
import { replayDecisions } from "@insightaxis/agent";
import { expect, it } from "vitest";
import candles from "./fixtures/engine-golden-candles.json";

it("keeps the engine-only replay decisions on the frozen candles", async () => {
  const bars = candles.map(([t, o, h, l, c, v]) => ({ t: t!, o: o!, h: h!, l: l!, c: c!, v: v!, closed: true }));
  const decisions = await replayDecisions({
    instrument: { venue: "binance", symbol: "BTC/USDT", marketType: "spot", assetClass: "crypto", precision: 2, delayed: false, transport: "direct" },
    bars,
    timeframe: "1d",
    tfMs: 86_400_000,
    higher: [],
  });
  const canonical = JSON.stringify(decisions, (_, value: unknown) =>
    typeof value === "number" && !Number.isInteger(value) ? Number(value.toPrecision(12)) : value,
  );
  expect(decisions).toHaveLength(161);
  expect(decisions.filter((d) => d.plan)).toHaveLength(81);
  expect(createHash("sha256").update(canonical).digest("hex")).toBe("0b15244ca64e248fb0ccd9b8963e459d6b5faf0146fd0f7ecfa285e776e81ecd");
}, 15_000);
