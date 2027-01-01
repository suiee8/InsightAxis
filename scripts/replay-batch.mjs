// Runs a fixed list of replays through the web server and prints every result, good or bad, with n and ranges.
// The list and the parameters are fixed before any result is seen; this script never changes them.
//   node scripts/replay-batch.mjs [out.json]
import { replay, saveJson } from "./export-data.mjs";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const OUT = process.argv[2] ?? "artifacts/replay-batch.json";
const COMMON = { bars: 2000, fee_bps: 10, slippage_bps: 2 };
const RUNS = [
  { label: "BTC/USDT 1h, higher timeframes rebuilt from chart bars (control)", venue: "binance", symbol: "BTC/USDT", timeframe: "1h", mtf_source: "resampled" },
  { label: "BTC/USDT 1h, higher timeframes from their own history", venue: "binance", symbol: "BTC/USDT", timeframe: "1h", mtf_source: "own" },
  { label: "ETH/USDT 1h, own history", venue: "binance", symbol: "ETH/USDT", timeframe: "1h", mtf_source: "own" },
  { label: "BTC/USDT 4h, own 1D history", venue: "binance", symbol: "BTC/USDT", timeframe: "4h", mtf_source: "own" },
];
const day = (t) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
const pc = (x) => `${(x * 100).toFixed(0)}%`;
const grp = (g) =>
  !g || g.n === 0 ? "no trades" : g.status !== "ok" ? `n=${g.n} insufficient data` : `n=${g.n} won ${pc(g.win_rate)} (95% ${pc(g.win_rate_ci[0])} to ${pc(g.win_rate_ci[1])}) mean ${g.mean_r.toFixed(2)}R (lower bound ${g.mean_r_lcb.toFixed(2)}R)`;

const results = [];
for (const r of RUNS) {
  const { label, ...req } = r;
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/replay`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...req, ...COMMON }) });
  if (!res.ok) {
    console.log(`\n### ${label}\nFAILED HTTP ${res.status}`);
    results.push({ label, error: res.status >= 500 ? "Server error" : "Request rejected" });
    continue;
  }
  const checked = replay.safeParse(await res.json());
  if (!checked.success) throw Error("Unexpected replay response for " + label);
  const j = checked.data;
  const wall = Date.now() - t0;
  const s = j.summary;
  results.push({ label, req, wall_ms: wall, decide_ms: j.decide_ms, higher: j.higher, summary: s, id: j.id });
  console.log(`\n### ${label}`);
  console.log(`engine ${s.engine.fingerprint}; ${j.bars} bars, ${j.decisions} decisions ${day(s.first)} to ${day(s.last)} UTC; split ${day(s.split_at)}; ${s.open_at_end} open at end (excluded); decide ${(j.decide_ms / 1000).toFixed(1)} s`);
  console.log(`higher timeframes: ${j.higher.map((h) => `${h.timeframe} ${h.bars} bars from ${h.first ? day(h.first).slice(0, 10) : "n/a"}`).join(", ") || "rebuilt from chart bars"}`);
  for (const [name, seg] of [["IN SAMPLE (oldest 70%)", s.in], ["OUT OF SAMPLE (newest 30%)", s.out]]) {
    const d = seg.decisions;
    console.log(`-- ${name}: ${d.decisions} decisions (${d.long} long, ${d.short} short, ${d.neutral} neutral, ${d.no_trade} no trade, ${d.skipped_overlap} skipped for an open trade); ${seg.trades} trades; outcomes ${JSON.stringify(seg.outcomes)}; ${seg.ambiguous} ambiguous; mean cost ${seg.mean_cost_r === null ? "n/a" : seg.mean_cost_r.toFixed(3) + "R"}`);
    console.log(`   overall: ${grp(seg.overall)}`);
    for (const [by, g] of [["setup", seg.by_setup], ["pattern", seg.by_pattern], ["wave_type", seg.by_wave_type], ["side", seg.by_side], ["band", seg.by_band]]) {
      for (const [k, v] of Object.entries(g)) console.log(`   ${by} ${k}: ${grp(v)}`);
    }
  }
}
await saveJson(OUT, results, true);
console.log(`\nwritten ${OUT}`);
