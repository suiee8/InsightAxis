// Market worker: owns the browser-direct exchange WebSocket, the live-bar math
// (kline + aggTrade merge) and the incremental indicator bank. The page only
// receives ready-to-draw bars and indicator values.

import { IndicatorBank, type Bar, type IndicatorSpec } from "@insightaxis/indicators";
import { BinanceSocket, binanceStreamSymbol, parseCombined, streamsFor, tickerStream, type Parsed } from "./binance";
import { LiveBarAssembler, type BarEvent } from "./live-bar";
import {
  TF_MS,
  streamKey,
  type BarUpdate,
  type FromWorker,
  type SnapshotBars,
  type StreamRef,
  type Ticker,
  type ToWorker,
} from "./types";

// The app compiles with the DOM lib; the WebWorker lib cannot be mixed into the same
// program, so the worker scope is typed with the two members this file uses.
interface WorkerScope {
  postMessage(message: FromWorker, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent<ToWorker>) => void) | null;
}
const scope = globalThis as unknown as WorkerScope;

interface Buffered {
  parsed: Parsed;
  recvAt: number;
}

interface StreamCtx {
  key: string;
  ref: StreamRef;
  sym: string;
  specs: IndicatorSpec[];
  historyLimit: number;
  bank: IndicatorBank;
  asm: LiveBarAssembler;
  live: boolean;
  buffer: Buffered[];
  maxTradeId: number;
  abort: AbortController;
  retryTimer: ReturnType<typeof setTimeout> | null;
  attempt: number;
}

const MAX_BUFFER = 20_000;

let apiUrl = "http://localhost:8000";
let socket: BinanceSocket | null = null;
const streams = new Map<string, StreamCtx>();
let tickerSymbols: string[] = [];
const pendingTickers = new Map<string, Ticker>();
let tickerTimer: ReturnType<typeof setTimeout> | null = null;

const post = (msg: FromWorker, transfer: Transferable[] = []): void => scope.postMessage(msg, transfer);

function desiredStreams(): Set<string> {
  const out = new Set<string>();
  for (const ctx of streams.values()) streamsFor(ctx.ref.symbol, ctx.ref.tf).forEach((s) => out.add(s));
  for (const s of tickerSymbols) out.add(tickerStream(s));
  return out;
}

function syncSocket(): void {
  socket?.setStreams(desiredStreams());
}

// ---- history ---------------------------------------------------------------------------------

interface CandlesResponse {
  source: string;
  delayed: boolean;
  fetched_at: number;
  columns?: { ts: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[]; is_closed: boolean[] };
}

async function loadHistory(ctx: StreamCtx): Promise<void> {
  const { ref } = ctx;
  const q = new URLSearchParams({
    venue: ref.venue,
    symbol: ref.symbol,
    timeframe: ref.tf,
    limit: String(ctx.historyLimit),
    format: "columns",
  });
  try {
    const res = await fetch(`${apiUrl}/api/v1/candles?${q}`, {
      signal: AbortSignal.any([ctx.abort.signal, AbortSignal.timeout(15_000)]),
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}) as { detail?: unknown });
      throw new Error(`history HTTP ${res.status}: ${String((detail as { detail?: unknown }).detail ?? res.statusText)}`);
    }
    const body = (await res.json()) as CandlesResponse;
    if (ctx.abort.signal.aborted || streams.get(ctx.key) !== ctx) return;
    const cols = body.columns;
    if (!cols) throw new Error("history response has no columns");
    const bars: Bar[] = cols.ts.map((t, i) => ({
      t,
      o: cols.o[i] as number,
      h: cols.h[i] as number,
      l: cols.l[i] as number,
      c: cols.c[i] as number,
      v: cols.v[i] as number,
      closed: cols.is_closed[i] as boolean,
    }));
    ctx.asm.seed(bars, ctx.maxTradeId);
    const ind = ctx.bank.load(bars);
    const snap: SnapshotBars = {
      t: Float64Array.from(bars, (b) => b.t),
      o: Float64Array.from(bars, (b) => b.o),
      h: Float64Array.from(bars, (b) => b.h),
      l: Float64Array.from(bars, (b) => b.l),
      c: Float64Array.from(bars, (b) => b.c),
      v: Float64Array.from(bars, (b) => b.v),
      closed: Uint8Array.from(bars, (b) => (b.closed ? 1 : 0)),
    };
    post(
      {
        type: "snapshot",
        key: ctx.key,
        meta: [...ctx.bank.meta],
        columns: [...ctx.bank.columns],
        bars: snap,
        ind,
        source: body.source,
        delayed: body.delayed,
        fetchedAt: body.fetched_at,
      },
      [snap.t.buffer, snap.o.buffer, snap.h.buffer, snap.l.buffer, snap.c.buffer, snap.v.buffer, snap.closed.buffer, ...ind.map((a) => a.buffer)],
    );
    ctx.attempt = 0;
    ctx.live = true;
    const buffered = ctx.buffer;
    ctx.buffer = [];
    for (const b of buffered) handleParsed(ctx, b.parsed, b.recvAt, true);
  } catch (e) {
    if (ctx.abort.signal.aborted || streams.get(ctx.key) !== ctx) return;
    const retryInMs = Math.min(30_000, 2_000 * 2 ** ctx.attempt);
    ctx.attempt++;
    post({ type: "history-error", key: ctx.key, message: e instanceof Error ? e.message : String(e), retryInMs });
    ctx.retryTimer = setTimeout(() => {
      ctx.retryTimer = null;
      void loadHistory(ctx);
    }, retryInMs);
  }
}

// ---- live ------------------------------------------------------------------------------------

function toUpdates(ctx: StreamCtx, events: BarEvent[]): BarUpdate[] | "resync" {
  const out: BarUpdate[] = [];
  for (const ev of events) {
    switch (ev.kind) {
      case "forming":
        out.push({ bar: ev.bar, ind: ctx.bank.peek(ev.bar) });
        break;
      case "close": {
        const ind = ev.bar.t === ctx.bank.lastCommittedTime ? ctx.bank.amend(ev.bar) : ctx.bank.commit(ev.bar);
        out.push({ bar: ev.bar, ind });
        break;
      }
      case "amend": {
        if (ev.bar.t !== ctx.bank.lastCommittedTime) break;
        out.push({ bar: ev.bar, ind: ctx.bank.amend(ev.bar) });
        const f = ctx.asm.formingBar;
        if (f) out.push({ bar: f, ind: ctx.bank.peek(f) });
        break;
      }
      case "resync":
        return "resync";
    }
  }
  // Keep only the last update per bar time, preserving ascending order.
  const byT = new Map<number, BarUpdate>();
  for (const u of out) {
    byT.delete(u.bar.t);
    byT.set(u.bar.t, u);
  }
  return [...byT.values()].sort((a, b) => a.bar.t - b.bar.t);
}

function handleParsed(ctx: StreamCtx, p: Parsed, recvAt: number, replay = false): void {
  let events: BarEvent[];
  let exchTs: number;
  if (p.kind === "trade") {
    events = ctx.asm.onTrade(p.trade);
    exchTs = p.eventTime;
  } else if (p.kind === "kline") {
    events = ctx.asm.onKline(p.kline);
    exchTs = p.eventTime;
  } else return;
  if (!events.length) return;
  const updates = toUpdates(ctx, events);
  if (updates === "resync") {
    restart(ctx);
    return;
  }
  if (updates.length) post({ type: "updates", key: ctx.key, updates, recvAt, exchTs, replay });
}

function onSocketMessage(raw: string, recvAt: number): void {
  let p: Parsed;
  try {
    p = parseCombined(raw);
  } catch {
    return; // non-JSON frames are ignored
  }
  if (p.kind === "other") return;
  socket?.noteLag(p.eventTime, recvAt);
  if (p.kind === "ticker") {
    const symbol = tickerSymbols.find((s) => binanceStreamSymbol(s) === p.sym);
    if (symbol) pendingTickers.set(symbol, { symbol, ...p.ticker });
    if (!tickerTimer) {
      tickerTimer = setTimeout(() => {
        tickerTimer = null;
        post({ type: "tickers", tickers: [...pendingTickers.values()] });
        pendingTickers.clear();
      }, 250);
    }
    return;
  }
  for (const ctx of streams.values()) {
    if (ctx.sym !== p.sym) continue;
    if (p.kind === "kline" && p.interval !== ctx.ref.tf) continue;
    if (p.kind === "trade") ctx.maxTradeId = Math.max(ctx.maxTradeId, p.trade.l);
    if (!ctx.live) {
      ctx.buffer.push({ parsed: p, recvAt });
      if (ctx.buffer.length > MAX_BUFFER) ctx.buffer.splice(0, ctx.buffer.length - MAX_BUFFER);
      continue;
    }
    handleParsed(ctx, p, recvAt);
  }
}

// ---- stream lifecycle ------------------------------------------------------------------------

function openStream(ref: StreamRef, specs: IndicatorSpec[], historyLimit: number): void {
  const key = streamKey(ref);
  closeStream(key);
  const ctx: StreamCtx = {
    key,
    ref,
    sym: binanceStreamSymbol(ref.symbol),
    specs,
    historyLimit,
    bank: new IndicatorBank(specs),
    asm: new LiveBarAssembler(TF_MS[ref.tf]),
    live: false,
    buffer: [],
    maxTradeId: -1,
    abort: new AbortController(),
    retryTimer: null,
    attempt: 0,
  };
  streams.set(key, ctx);
  syncSocket(); // subscribe first so nothing is missed while history loads
  void loadHistory(ctx);
}

function restart(ctx: StreamCtx): void {
  openStream(ctx.ref, ctx.specs, ctx.historyLimit);
}

function closeStream(key: string): void {
  const ctx = streams.get(key);
  if (!ctx) return;
  ctx.abort.abort();
  if (ctx.retryTimer) clearTimeout(ctx.retryTimer);
  streams.delete(key);
  syncSocket();
}

scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  switch (m.type) {
    case "configure":
      apiUrl = m.apiUrl;
      socket = new BinanceSocket(m.binanceWsUrl, {
        onMessage: onSocketMessage,
        onStatus: (status) => post({ type: "feed", status }),
      });
      syncSocket();
      break;
    case "open":
      openStream(m.ref, m.specs, m.historyLimit);
      break;
    case "close":
      closeStream(m.key);
      break;
    case "tickers":
      tickerSymbols = [...m.symbols];
      syncSocket();
      break;
  }
};
