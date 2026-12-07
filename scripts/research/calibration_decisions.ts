import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { engineFingerprint, replayDecisions } from "../../packages/agent/src/replay";

async function main() {
  const market = process.argv[2];
  if (market !== "BTCUSDT" && market !== "ETHUSDT") throw new Error("Select an eligible verified spot series");
  const root = "data/four-asset-calibration";
  const inventory = JSON.parse(await readFile(`${root}/inventory.json`, "utf8"));
  const bytes = await readFile(`${root}/${market}.json`);
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (!inventory[market]?.verified || inventory[market].normalized_sha256 !== digest) {
    throw new Error("Data does not match the verified inventory");
  }
  const rows = JSON.parse(bytes.toString("utf8")) as [number, number, number, number, number, number, number][];
  const start = Date.UTC(2018, 0, 1);
  const end = Date.UTC(2025, 2, 1);
  const tfMs = 86_400_000;
  if (rows.length !== (end - start) / tfMs || rows.some((r, i) => r[0] !== start + i * tfMs)) {
    throw new Error("Unregistered candle calendar");
  }
  const decisions = await replayDecisions({
    instrument: { venue: "binance", symbol: `${market.slice(0, 3)}/USDT`, assetClass: "crypto",
      marketType: "spot", delayed: false, transport: "direct", precision: 2 },
    timeframe: "1d",
    tfMs,
    bars: rows.map(([t, o, h, l, c, v, bv]) => ({ t, o, h, l, c, v, bv, closed: true })),
    onProgress: (done, total) => {
      if (done % 500 === 0) console.log(`${market} ${done}/${total} decisions`);
    },
  });
  await writeFile(`${root}/${market}-decisions.json`,
    JSON.stringify({ fingerprint: engineFingerprint(), inputSha256: digest, decisions }) + "\n");
  console.log(market, decisions.length, "frozen-engine decisions", engineFingerprint());
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
