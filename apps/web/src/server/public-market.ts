import { CHART_MARKETS, type ActiveMarket } from "@/lib/markets";

import { TIMEFRAMES as frames } from "./analysis-input";
const markets = new Map(CHART_MARKETS.map(m => [m.venue + ":" + m.symbol, m]));
const reply = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "cache-control": "no-store", "x-ia-source": "binance" },
});

function instrument(m: ActiveMarket) {
  const base = m.symbol.split("/")[0];
  return {
    venue: m.venue, symbol: m.symbol, name: m.name, asset_class: m.assetClass,
    market_type: m.marketType, base, quote: "USDT", exchange: m.venue, delayed: false,
    transport: "direct", timeframes: frames, currency: "USDT", timezone: null, session: null,
    price_precision: m.id === "btc-perp" ? 1 : 2,
  };
}

async function exchange(m: ActiveMarket, route: string, params: Record<string,string> = {}) {
  const root = m.marketType === "spot" ? "https://data-api.binance.vision/api/v3/" : "https://fapi.binance.com/fapi/v1/";
  const query = new URLSearchParams({ symbol: instrument(m).base + "USDT", ...params });
  const res = await fetch(root + route + "?" + query, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw Error("Exchange unavailable");
  return res.json();
}

function number(value: unknown) {
  const n = Number(value);
  if (value == null || value === "" || !Number.isFinite(n)) throw Error("Invalid exchange field");
  return n;
}

async function quote(m: ActiveMarket) {
  const q = await exchange(m, "ticker/24hr");
  const ts = number(q.closeTime);
  return { venue: m.venue, symbol: m.symbol, last: number(q.lastPrice), ref: number(q.openPrice),
    high: number(q.highPrice), low: number(q.lowPrice), volume_quote: number(q.quoteVolume),
    ts, delayed: Math.abs(Date.now()-ts) > 30000, change_pct: number(q.priceChangePercent) };
}

export async function publicMarket(path: string, p: URLSearchParams) {
  const invalid = () => reply({ detail: "Unsupported market or interval." }, 422);
  if (path === "/api/v1/quotes") {
    const ids = [...new Set((p.get("ids") ?? "").split(","))];
    if (!ids.every(id => markets.has(id))) return invalid();
    const results = await Promise.allSettled(ids.map(id => quote(markets.get(id)!)));
    const quotes = Object.fromEntries(results.flatMap((r,i) => r.status === "fulfilled" ? [[ids[i],r.value]] : []));
    if (!Object.keys(quotes).length) return reply({detail:"Exchange quotes unavailable."},503);
    return reply({ quotes, errors: {}, last_closes: {}, fetched_at: Date.now() });
  }
  const m = markets.get(p.get("venue") + ":" + p.get("symbol"));
  if (!m) return invalid();
  if (path === "/api/v1/instrument") return reply(instrument(m));
  const timeframe = p.get("timeframe") ?? "";
  const limit = Math.min(Number(p.get("limit") ?? "500"),1000);
  if (!(frames as readonly string[]).includes(timeframe) || !Number.isInteger(limit) || limit < 1) return invalid();
  const params: Record<string,string> = { interval: timeframe, limit: String(p.has("since") ? Math.min(99,limit) : limit) };
  for (const [key,field] of [["since","startTime"],["end","endTime"]] as const) {
    const v = p.get(key);
    if (v === null) continue;
    if (!/^\d{1,13}$/.test(v)) return invalid();
    params[field] = v;
  }
  try {
    const rows: unknown[][] = await exchange(m,"klines",params);
    if (!Array.isArray(rows) || !rows.length) throw Error("Missing candles");
    const now = Date.now();
    const col = (i: number) => rows.map(row => number(row[i]));
    const closes = col(6);
    const stale = !p.has("end") && closes[closes.length-1]! < now - 30000;
    return reply({ symbol:m.symbol, venue:m.venue, timeframe, source:"binance", delayed:stale,
      stale, fetched_at:now, has_more:rows.length === limit, instrument:instrument(m),
      format:"columns", count:rows.length, columns: { ts:col(0), o:col(1), h:col(2), l:col(3),
        c:col(4), v:col(5), bv:col(9), is_closed:closes.map(t => t < now) } });
  } catch {
    return reply({ detail:"Exchange candles unavailable." },503);
  }
}
