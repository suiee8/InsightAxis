// Subscribes to a few relay streams on a running API and reports what arrives.
//   node scripts/e2e/relay-probe.mjs [seconds]
const secs = Number(process.argv[2] ?? 20);
const url = (process.env.IA_RELAY_URL ?? "ws://127.0.0.1:8000") + "/ws/v1/live";
const subs = [
  { venue: "coinbase", symbol: "BTC/USD", tf: "1m" },
  { venue: "binance", symbol: "BTC/USDT:USDT", tf: "1m" },
  { venue: "yahoo", symbol: "EURUSD=X", tf: "1m" },
];
const ws = new WebSocket(url, { headers: { Origin: "http://localhost:3000" } });
const seen = new Map();
ws.onopen = () => subs.forEach((s) => ws.send(JSON.stringify({ op: "subscribe", ...s })));
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const id = m.id ?? m.type;
  if (!seen.has(id)) seen.set(id, { bars: 0, kinds: new Map(), status: [], errors: [], lastBar: null, lagMs: [] });
  const s = seen.get(id);
  if (m.type === "bar") {
    s.bars++;
    s.kinds.set(m.kind, (s.kinds.get(m.kind) ?? 0) + 1);
    s.lastBar = m.bar;
    if (m.src_ts) s.lagMs.push(m.srv_ts - m.src_ts);
  } else if (m.type === "status") s.status.push(`${m.state}/${m.transport}${m.delayed ? "/delayed" : ""}`);
  else if (m.type === "error") s.errors.push(m.message);
};
ws.onerror = (e) => console.log("socket error", e.message ?? e);
setTimeout(() => {
  for (const [id, s] of seen) {
    const lag = s.lagMs.sort((a, b) => a - b);
    console.log(id, JSON.stringify({ bars: s.bars, kinds: Object.fromEntries(s.kinds), status: [...new Set(s.status)], errors: s.errors, lastBar: s.lastBar, exchToRelayP50: lag[Math.floor(lag.length / 2)] ?? null }));
  }
  process.exit(0);
}, secs * 1000);
