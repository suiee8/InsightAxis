// Market worker. Owns every live connection (browser-direct exchange sockets and the backend
// relay), the live-bar math, history loading/paging/backfill and the incremental indicator
// bank. The page only receives ready-to-draw bars, indicator values and status.

import { IndicatorBank, type Bar, type IndicatorSpec } from "@insightaxis/indicators";
import { EwEngine, type EwEvent, type EwState } from "@insightaxis/ew-engine";
import { PatternSuite, type PatternEvent } from "@insightaxis/patterns";
import { LiveBarAssembler, type BarEvent, type Trade } from "./live-bar";
import { BOOK_LEVELS, imbalance } from "./book";
import { applyEvents } from "./series";
import { ManagedSocket, relayProtocol } from "./socket";
import { PROTOCOLS, directRoute, tickerRoute, type DirectRoute, type Parsed, type Protocol } from "./venues";
import { volumeProfile } from "./volume-profile";
import {
  TF_MS,
  epochNow,
  instrumentKey,
  streamKey,
  type ClockStatus,
  type FromWorker,
  type Instrument,
  type SnapshotBars,
  type StreamRef,
  type StreamStatus,
  type Ticker,
  type ToWorker,
  type WatchRef,
} from "./types";

// The app compiles with the DOM lib; the WebWorker lib cannot be mixed into the same
// program, so the worker scope is typed with the two members this file uses.
interface WorkerScope {
  postMessage(message: FromWorker, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent<ToWorker>) => void) | null;
}
const scope = globalThis as unknown as WorkerScope;
const post = (msg: FromWorker, transfer: Transferable[] = []): void => scope.postMessage(msg, transfer);

const PUBLIC_LIVE = process.env.NEXT_PUBLIC_APP_MODE === "demo" && process.env.NEXT_PUBLIC_LIVE_MARKETS === "true";
const SNAPSHOT_ONLY = process.env.NEXT_PUBLIC_APP_MODE === "demo" && !PUBLIC_LIVE;
const PAGE = 5000;
const MAX_BARS = 250_000;
const MAX_BUFFER = 20_000;
const STREAM_STALE_MS = 30_000;
const FALLBACK_AFTER_MS = 12_000;

interface Buffered {
  ev: BarEvent[];
  recvAt: number;
  exchTs: number | null;
}

interface StreamCtx {
  key: string;
  ref: StreamRef;
  specs: IndicatorSpec[];
  historyBars: number;
  inst: Instrument | null;
  route: DirectRoute | null;
  profileTrades?: Trade[];
  bank: IndicatorBank;
  patterns: PatternSuite;
  ew: EwEngine;
  asm: LiveBarAssembler | null;
  bars: Bar[];
  live: boolean;
  refreshing: boolean;
  buffer: Buffered[];
  maxSeq: number;
  abort: AbortController;
  retryTimer: ReturnType<typeof setTimeout> | null;
  attempt: number;
  hasMore: boolean;
  loadingOlder: boolean;
  status: StreamStatus;
  /** Latest state reported by the relay for this stream (applied once history is loaded). */
  remoteState: StreamStatus["state"] | null;
}

let wsUrls: Record<string, string> = {};
const sockets = new Map<string, ManagedSocket>();
let relay: ManagedSocket | null = null;
const streams = new Map<string, StreamCtx>();
const instruments = new Map<string, Promise<Instrument>>();
const clock: ClockStatus = { serverOffsetMs: null, rttMs: null, venueOffsetMs: {}, measuredAt: null };

// ---- HTTP ------------------------------------------------------------------------------------

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function getJson<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const q = new URLSearchParams(params);
  const res = await fetch(`${path}?${q}`, {
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
  });
  if (!SNAPSHOT_ONLY && /demo|fixture/i.test(res.headers.get("x-ia-source") ?? "")) {
    throw new HttpError(503, "Demo or fixture data is blocked in this mode.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
    const detail = typeof body.detail === "string" ? body.detail : res.statusText;
    throw new HttpError(res.status, `HTTP ${res.status}: ${detail}`);
  }
  return (await res.json()) as T;
}

function instrument(venue: string, symbol: string): Promise<Instrument> {
  const k = instrumentKey(venue, symbol);
  let p = instruments.get(k);
  if (!p) {
    p = getJson<Instrument>("/api/v1/instrument", { venue, symbol });
    p.catch(() => instruments.delete(k));
    instruments.set(k, p);
  }
  return p;
}

interface CandlesResponse {
  source: string;
  delayed: boolean;
  fetched_at: number;
  has_more: boolean;
  stale: boolean;
  instrument: Instrument;
  columns: { ts: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[]; bv?: (number | null)[]; is_closed: boolean[] };
}

function toBars(c: CandlesResponse["columns"]): Bar[] {
  return c.ts.map((t, i) => ({
    t,
    o: c.o[i] as number,
    h: c.h[i] as number,
    l: c.l[i] as number,
    c: c.c[i] as number,
    v: c.v[i] as number,
    closed: c.is_closed[i] as boolean,
    // Taker-buy volume only where the venue reported it (null means unknown, never zero).
    ...(typeof c.bv?.[i] === "number" ? { bv: c.bv[i] as number } : {}),
  }));
}

function candles(ref: StreamRef, extra: Record<string, string>, signal: AbortSignal): Promise<CandlesResponse> {
  return getJson<CandlesResponse>(
    "/api/v1/candles",
    { venue: ref.venue, symbol: ref.symbol, timeframe: ref.tf, format: "columns", ...extra },
    signal,
  );
}

// ---- clock -----------------------------------------------------------------------------------

async function syncClock(): Promise<void> {
  try {
    const t0 = epochNow();
    const body = await getJson<{ server_time: number; venues: Record<string, { offset_ms: number }> }>("/api/v1/time", {});
    const t1 = epochNow();
    const rtt = t1 - t0;
    if (clock.rttMs === null || rtt < clock.rttMs * 3 || clock.measuredAt === null || t1 - clock.measuredAt > 600_000) {
      clock.serverOffsetMs = body.server_time - (t0 + t1) / 2;
      clock.rttMs = rtt;
      clock.measuredAt = t1;
    }
    const venueOffsetMs: Record<string, number> = {};
    for (const [v, s] of Object.entries(body.venues)) venueOffsetMs[v] = (clock.serverOffsetMs ?? 0) + s.offset_ms;
    clock.venueOffsetMs = venueOffsetMs;
    // Right after an API restart the exchange probes may not have finished yet.
    if (Object.keys(body.venues).length === 0) setTimeout(() => void syncClock(), 10_000);
    post({ type: "clock", status: { ...clock, venueOffsetMs: { ...venueOffsetMs } } });
  } catch {
    /* the API may be starting; the next attempt retries */
  }
}

const venueOf = (protocolId: string): string => protocolId.split("-")[0] as string;

// ---- sockets ---------------------------------------------------------------------------------

function directSocket(p: Protocol): ManagedSocket {
  let s = sockets.get(p.id);
  if (!s) {
    const base = wsUrls[p.id] ?? wsUrls[venueOf(p.id)] ?? "";
    s = new ManagedSocket(p, base, {
      onMessage: (raw, recvAt) => onDirectMessage(p, raw, recvAt),
      onStatus: (status) => {
        post({ type: "feed", status });
        if (status.state !== "offline" && status.state !== "reconnecting") return;
        for (const ctx of streams.values()) {
          if (ctx.route?.protocol !== p || !ctx.live) continue;
          if (status.state === "offline") setStatus(ctx, { state: "stale", detail: "Browser offline." });
          else if (ctx.status.state === "live") setStatus(ctx, { state: "reconnecting", detail: "Exchange connection interrupted." });
        }
      },
      onReconnected: () => {
        for (const ctx of streams.values()) if (ctx.route?.protocol === p) void backfill(ctx);
      },
    });
    sockets.set(p.id, s);
  }
  return s;
}

function relaySocket(): ManagedSocket {
  if (!relay) {
    relay = new ManagedSocket(
      relayProtocol,
      wsUrls.relay ?? "",
      {
        onMessage: onRelayMessage,
        onStatus: (status) => post({ type: "feed", status }),
        onReconnected: () => {
          for (const ctx of streams.values()) if (!ctx.route) void backfill(ctx);
        },
      },
      "relay",
    );
  }
  return relay;
}

const tickerItems = new Map<string, WatchRef>();

function syncSockets(): void {
  if (SNAPSHOT_ONLY) return;
  const want = new Map<string, Set<string>>(PROTOCOLS.map((p) => [p.id, new Set<string>()]));
  const relayKeys = new Set<string>();
  for (const ctx of streams.values()) {
    if (!ctx.inst) continue;
    if (ctx.route) ctx.route.protocol.chartStreams(ctx.route.sym, ctx.ref.tf).forEach((s) => want.get(ctx.route?.protocol.id as string)?.add(s));
    else relayKeys.add(ctx.key);
  }
  for (const w of tickerItems.values()) {
    const r = tickerRoute(w.venue, w.symbol, w.marketType);
    if (r) want.get(r.protocol.id)?.add(r.protocol.tickerStream(r.sym));
  }
  for (const p of PROTOCOLS) {
    const set = want.get(p.id) as Set<string>;
    if (set.size || sockets.has(p.id)) directSocket(p).setStreams(set);
  }
  if (wsUrls.relay && (relayKeys.size || relay)) relaySocket().setStreams(relayKeys);
}

// ---- direct messages ---------------------------------------------------------------------------

const pendingTickers = new Map<string, Ticker>();
let tickerTimer: ReturnType<typeof setTimeout> | null = null;

function queueTicker(t: Ticker): void {
  if (!Number.isFinite(t.eventTime) || !Number.isFinite(t.last) || t.last <= 0) return;
  const pending = pendingTickers.get(t.key);
  if (pending && pending.eventTime > t.eventTime) return;
  pendingTickers.set(t.key, t);
  if (tickerTimer) return;
  tickerTimer = setTimeout(() => {
    tickerTimer = null;
    const tickers = [...pendingTickers.values()].filter(ticker => tickerItems.has(ticker.key));
    if (tickers.length) post({ type: "tickers", tickers });
    pendingTickers.clear();
  }, 250);
}

function onDirectMessage(p: Protocol, raw: string, recvAt: number): void {
  let m: Parsed;
  try {
    m = p.parse(raw);
  } catch {
    return; // non-JSON or unexpected frames are ignored
  }
  if (m.kind === "other") return;
  if (m.kind === "book") {
    onBook(p, m, recvAt);
    return;
  }
  const venue = venueOf(p.id);
  if (!Number.isFinite(m.eventTime) || Math.abs(recvAt + (clock.venueOffsetMs[venue] ?? 0) - m.eventTime) > STREAM_STALE_MS) return;
  sockets.get(p.id)?.noteLag(m.eventTime, recvAt, clock.venueOffsetMs[venue] ?? null);
  if (m.kind === "ticker") {
    for (const w of tickerItems.values()) {
      const r = tickerRoute(w.venue, w.symbol, w.marketType);
      if (r?.protocol === p && r.sym === m.sym) {
        queueTicker({ key: instrumentKey(w.venue, w.symbol), ...m.ticker, quoteVolume: m.ticker.quoteVolume, eventTime: m.eventTime, delayed: false });
      }
    }
    return;
  }
  for (const ctx of streams.values()) {
    if (ctx.route?.protocol !== p || ctx.route.sym !== m.sym || !ctx.asm) continue;
    let events: BarEvent[] = [];
    if (m.kind === "trades") {
      // Each Binance frame contains one aggregate with a unique last trade ID.
      // Replayed frames after a reconnect must not add the same volume twice.
      if (venue === "binance" && m.trades[0]!.seq <= ctx.maxSeq) continue;
      if (ctx.profileTrades) {
        ctx.profileTrades.push(...m.trades);
        if (ctx.profileTrades.length > 21_000) ctx.profileTrades.splice(0, ctx.profileTrades.length - 20_000);
      }
      for (const tr of m.trades) {
        ctx.maxSeq = Math.max(ctx.maxSeq, tr.seq);
        if (ctx.live) events.push(...ctx.asm.onTrade(tr));
      }
      if (!ctx.live) {
        // Buffer raw trades as synthetic events until history is seeded.
        bufferRaw(ctx, m, recvAt);
        continue;
      }
    } else {
      if (m.tf !== ctx.ref.tf) continue;
      if (!ctx.live) {
        bufferRaw(ctx, m, recvAt);
        continue;
      }
      events = ctx.asm.onKline(m.kline);
    }
    deliver(ctx, events, recvAt, m.eventTime, false);
  }
}

/** Order-book depth: reduced to one imbalance reading per stream and sent at most 4 times a second. */
const lastBookPost = new Map<string, number>();
function onBook(p: Protocol, m: Extract<Parsed, { kind: "book" }>, recvAt: number): void {
  const r = imbalance(m.bids, m.asks, BOOK_LEVELS);
  if (!r) return;
  for (const ctx of streams.values()) {
    if (ctx.route?.protocol !== p || ctx.route.sym !== m.sym) continue;
    if (recvAt - (lastBookPost.get(ctx.key) ?? 0) < 250) continue;
    lastBookPost.set(ctx.key, recvAt);
    post({ type: "book", key: ctx.key, reading: r, at: recvAt });
  }
}

// Raw messages that arrive before history are replayed through the assembler afterwards.
const rawBuffers = new Map<string, { m: Parsed; recvAt: number }[]>();
function bufferRaw(ctx: StreamCtx, m: Parsed, recvAt: number): void {
  const b = rawBuffers.get(ctx.key) ?? [];
  b.push({ m, recvAt });
  if (b.length > MAX_BUFFER) b.splice(0, b.length - MAX_BUFFER);
  rawBuffers.set(ctx.key, b);
}

function replayRaw(ctx: StreamCtx): void {
  const b = rawBuffers.get(ctx.key) ?? [];
  rawBuffers.delete(ctx.key);
  for (const { m, recvAt } of b) {
    if (!ctx.asm) break;
    let events: BarEvent[] = [];
    if (m.kind === "trades") for (const tr of m.trades) events.push(...ctx.asm.onTrade(tr));
    else if (m.kind === "kline") events = ctx.asm.onKline(m.kline);
    deliver(ctx, events, recvAt, m.kind === "other" ? null : m.eventTime, true);
  }
}

// ---- relay messages ----------------------------------------------------------------------------

interface RelayMsg {
  type: string;
  id?: string;
  kind?: "forming" | "close" | "amend";
  bar?: [number, number, number, number, number, number];
  final?: boolean;
  src_ts?: number | null;
  srv_ts?: number;
  state?: string;
  transport?: "relay" | "poll";
  delayed?: boolean;
  detail?: string;
  message?: string;
  reason?: string;
  t?: number;
}

function onRelayMessage(raw: string, recvAt: number): void {
  let m: RelayMsg;
  try {
    m = JSON.parse(raw) as RelayMsg;
  } catch {
    return;
  }
  if (m.type === "pong" && m.t !== undefined && m.srv_ts !== undefined) {
    const rtt = recvAt - m.t;
    if (clock.rttMs === null || rtt <= clock.rttMs) {
      clock.serverOffsetMs = m.srv_ts - (m.t + recvAt) / 2;
      clock.rttMs = rtt;
      clock.measuredAt = recvAt;
    }
    return;
  }
  const ctx = m.id ? streams.get(m.id) : undefined;
  if (!ctx || ctx.route) return;
  if (m.type === "bar" && m.bar && m.kind) {
    const [t, o, h, l, c, v] = m.bar;
    const bar: Bar = { t, o, h, l, c, v, closed: m.kind !== "forming" };
    const ev: BarEvent = m.kind === "forming" ? { kind: "forming", bar } : m.kind === "amend" ? { kind: "amend", bar } : { kind: "close", bar, final: !!m.final };
    if (m.srv_ts !== undefined) relay?.noteLag(m.srv_ts, recvAt, clock.serverOffsetMs);
    if (!ctx.live) {
      ctx.buffer.push({ ev: [ev], recvAt, exchTs: m.src_ts ?? null });
      if (ctx.buffer.length > MAX_BUFFER) ctx.buffer.splice(0, ctx.buffer.length - MAX_BUFFER);
      return;
    }
    deliver(ctx, [ev], recvAt, m.src_ts ?? null, false);
  } else if (m.type === "status" && m.state) {
    const state = relayState(m.state);
    const displayed = state === "live" && m.transport !== "poll" && !freshExchangeEvent(ctx, recvAt)
      ? ctx.status.state === "stale" ? "stale" : "waiting" : state;
    ctx.remoteState = state;
    // Until history is on the chart the badge says "loading", whatever the source reports.
    setStatus(ctx, { state: ctx.live ? displayed : "loading", transport: m.transport ?? "relay", delayed: m.delayed ?? ctx.status.delayed, detail: m.detail ?? "" });
  } else if (m.type === "error") {
    setStatus(ctx, { state: "error", detail: m.message ?? "relay error" });
  } else if (m.type === "resync") {
    restart(ctx);
  }
}

// ---- stream status -----------------------------------------------------------------------------

function relayState(state: string): StreamStatus["state"] {
  switch (state) {
    case "waiting": case "closed": case "live": case "stale": case "reconnecting": return state;
    case "connecting": return "waiting";
    default: return "error";
  }
}

function exchangeAge(ctx: StreamCtx, now: number): number {
  if (ctx.status.dataTime === null) return Infinity;
  return now + (clock.venueOffsetMs[ctx.ref.venue] ?? 0) - ctx.status.dataTime;
}

function freshExchangeEvent(ctx: StreamCtx, now: number): boolean {
  return Math.abs(exchangeAge(ctx, now)) <= STREAM_STALE_MS;
}

function setStatus(ctx: StreamCtx, patch: Partial<StreamStatus>): void {
  const next = { ...ctx.status, ...patch };
  const changed = (Object.keys(next) as (keyof StreamStatus)[]).some((k) => k !== "lastUpdateAt" && k !== "dataTime" && next[k] !== ctx.status[k]);
  ctx.status = next;
  if (changed) post({ type: "stream-status", status: { ...next } });
}

setInterval(() => {
  const now = epochNow();
  for (const ctx of streams.values()) {
    if (!ctx.live) continue;
    const quiet = ctx.status.state === "polling" ? now - (ctx.status.lastUpdateAt ?? 0) : exchangeAge(ctx, now);
    if ((ctx.status.state === "polling" || (ctx.status.state === "live" && ctx.status.transport !== "poll")) && Math.abs(quiet) > STREAM_STALE_MS) {
      setStatus(ctx, { state: "stale", detail: quiet < 0 ? "Exchange timestamp ahead of clock." : `No update for ${Math.round(quiet / 1000)} s.` });
    }
    post({ type: "stream-status", status: { ...ctx.status } });
  }
}, 2000);

// ---- delivery ----------------------------------------------------------------------------------

function deliver(ctx: StreamCtx, events: BarEvent[], recvAt: number, exchTs: number | null, replay: boolean): void {
  if (!events.length) return;
  const updates = applyEvents(ctx.bars, ctx.bank, events);
  if (updates === "resync") {
    restart(ctx);
    return;
  }
  if (!updates.length) return;
  const found = feedPatterns(ctx, updates);
  const ewFound = feedEw(ctx, updates);
  ctx.status.lastUpdateAt = recvAt;
  // Buffered frames can be old by the time a slow history request completes.
  const exchangeNow = (replay ? epochNow() : recvAt) + (clock.venueOffsetMs[ctx.ref.venue] ?? 0);
  const fresh = exchTs !== null && Math.abs(exchangeNow - exchTs) <= STREAM_STALE_MS;
  if (fresh) ctx.status.dataTime = Math.max(ctx.status.dataTime ?? 0, exchTs);
  if (fresh && ctx.status.state !== "live" && (ctx.route || ctx.status.transport !== "poll")) {
    setStatus(ctx, {
      state: "live", cachedAt: null, detail: "",
      ...(ctx.route ? { transport: "direct", delayed: ctx.inst?.delayed ?? false } : {}),
    });
  }
  post({ type: "updates", key: ctx.key, updates, recvAt, exchTs, replay });
  if (found && (found.reset || found.events.length)) post({ type: "patterns", key: ctx.key, events: found.events, reset: found.reset });
  if (ewFound && (ewFound.state || ewFound.events.length)) post({ type: "ew", key: ctx.key, events: ewFound.events, state: ewFound.state });
}

/** Same rule as the patterns: closed bars only; a corrected last bar rebuilds the engine and replaces the page's state. */
function feedEw(ctx: StreamCtx, updates: readonly { bar: Bar }[]): { events: EwEvent[]; state: EwState | null } | null {
  const closed = updates.filter((u) => u.bar.closed);
  if (!closed.length) return null;
  if (closed.some((u) => u.bar.t <= ctx.ew.lastTime)) {
    ctx.ew = new EwEngine();
    ctx.ew.load(ctx.bars);
    return { events: [], state: ctx.ew.state() };
  }
  const events: EwEvent[] = [];
  for (const u of closed) events.push(...ctx.ew.next(u.bar));
  return { events, state: null };
}

/**
 * Feed newly closed bars to the pattern engines. Events only ever come from closed bars and are never
 * revised. The one exception is a venue correcting the last closed bar: that bar is already inside the
 * engines, so they are rebuilt from the stored bars and the page replaces its events.
 */
function feedPatterns(ctx: StreamCtx, updates: readonly { bar: Bar }[]): { events: PatternEvent[]; reset: boolean } | null {
  const closed = updates.filter((u) => u.bar.closed);
  if (!closed.length) return null;
  if (closed.some((u) => u.bar.t <= ctx.patterns.lastT)) {
    ctx.patterns = new PatternSuite();
    return { events: ctx.patterns.load(ctx.bars), reset: true };
  }
  const events: PatternEvent[] = [];
  for (const u of closed) events.push(...ctx.patterns.next(u.bar));
  return { events, reset: false };
}

function snapshot(ctx: StreamCtx, meta: { source: string; delayed: boolean; stale: boolean; fetchedAt: number }, prepended: number, keepView = false): void {
  const bars = ctx.bars;
  const ind = ctx.bank.load(bars);
  ctx.patterns = new PatternSuite();
  const patterns = ctx.patterns.load(bars); // closed bars only; a forming last bar is skipped
  ctx.ew = new EwEngine();
  ctx.ew.load(bars);
  const ew = ctx.ew.state();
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
      instrument: ctx.inst as Instrument,
      source: meta.source,
      delayed: meta.delayed,
      hasMore: ctx.hasMore,
      stale: meta.stale,
      fetchedAt: meta.fetchedAt,
      prepended,
      keepView,
      patterns,
      ew,
    },
    [snap.t.buffer, snap.o.buffer, snap.h.buffer, snap.l.buffer, snap.c.buffer, snap.v.buffer, snap.closed.buffer, ...ind.map((a) => a.buffer)],
  );
}

const lastMeta = new Map<string, { source: string; delayed: boolean; stale: boolean; fetchedAt: number }>();

async function loadHistory(ctx: StreamCtx): Promise<void> {
  try {
    const initial = candles(ctx.ref, { limit: SNAPSHOT_ONLY ? "500" : String(Math.min(PAGE, ctx.historyBars)) }, ctx.abort.signal);
    // Start buffering early when possible. A slow or failed metadata request
    // must never block the same metadata delivered with the candles.
    const prepareFeed = ctx.inst ? Promise.resolve() : Promise.race([
      instrument(ctx.ref.venue, ctx.ref.symbol).catch(() => initial.then(body => body.instrument)),
      initial.then(body => body.instrument),
    ]).then((inst) => {
      if (streams.get(ctx.key) !== ctx) return;
      if (!inst.timeframes.includes(ctx.ref.tf)) {
        throw new HttpError(422, `${inst.name} has no ${ctx.ref.tf} bars on ${ctx.ref.venue}`);
      }
      ctx.inst = inst;
      ctx.route = SNAPSHOT_ONLY ? null : directRoute(ctx.ref.venue, ctx.ref.symbol, inst.market_type);
      ctx.asm = ctx.route ? new LiveBarAssembler(TF_MS[ctx.ref.tf], { fillGaps: ctx.route.fillGaps }) : null;
      setStatus(ctx, { transport: ctx.route ? "direct" : inst.transport, delayed: inst.delayed });
      syncSockets(); // Start buffering trades while the initial history is in flight.
    });
    const [body] = await Promise.all([initial, prepareFeed]);
    if (!SNAPSHOT_ONLY && /demo|fixture/i.test(body.source)) {
      throw new HttpError(503, "Demo or fixture candles are blocked in this mode.");
    }
    const inst = ctx.inst;
    if (!inst || ctx.abort.signal.aborted || streams.get(ctx.key) !== ctx) return;
    let bars = toBars(body.columns);
    if (!bars.length) throw new HttpError(503, "No candles returned.");
    ctx.hasMore = body.has_more;
    // Deep history: page backwards until the requested bar count is reached.
    while (bars.length < ctx.historyBars && ctx.hasMore && bars.length) {
      const need = Math.min(PAGE, ctx.historyBars - bars.length);
      let older: CandlesResponse;
      try {
        older = await candles(ctx.ref, { limit: String(need), end: String((bars[0] as Bar).t - 1) }, ctx.abort.signal);
      } catch (error) {
        if (ctx.abort.signal.aborted || streams.get(ctx.key) !== ctx) return;
        // Retain the recent page and allow scroll-back to retry.
        if (error instanceof HttpError && [404, 422].includes(error.status)) ctx.hasMore = false;
        break;
      }
      if (ctx.abort.signal.aborted || streams.get(ctx.key) !== ctx) return;
      const ob = toBars(older.columns).filter((b) => b.t < (bars[0] as Bar).t);
      ctx.hasMore = older.has_more && ob.length > 0;
      if (!ob.length) break;
      bars = [...ob, ...bars];
    }
    ctx.bars = bars;
    ctx.asm?.seed(bars, ctx.maxSeq);
    const meta = { source: body.source, delayed: body.delayed, stale: body.stale, fetchedAt: body.fetched_at };
    ctx.status.cachedAt = body.stale ? ctx.bars.at(-1)?.t ?? null : null;
    lastMeta.set(ctx.key, meta);
    snapshot(ctx, meta, 0);
    ctx.attempt = 0;
    ctx.live = true;
    setStatus(ctx, {
      state: body.stale || SNAPSHOT_ONLY ? "stale" : ctx.remoteState && ctx.remoteState !== "live" ? ctx.remoteState :
        inst.transport === "poll" && ctx.remoteState === "live" ? "polling" : "waiting",
      delayed: inst.delayed || body.delayed,
      detail: SNAPSHOT_ONLY ? "Read-only demonstration snapshot." : body.stale ? "Upstream unavailable. Showing stored history." : "",
    });
    if (ctx.route) replayRaw(ctx);
    else {
      const buffered = ctx.buffer;
      ctx.buffer = [];
      for (const b of buffered) deliver(ctx, b.ev, b.recvAt, b.exchTs, true);
    }
  } catch (e) {
    if (ctx.abort.signal.aborted || streams.get(ctx.key) !== ctx) return;
    const message = e instanceof Error ? e.message : String(e);
    const permanent = e instanceof HttpError && (e.status === 404 || e.status === 422);
    const retryInMs = permanent ? 0 : Math.min(30_000, 2_000 * 2 ** ctx.attempt);
    ctx.attempt++;
    setStatus(ctx, { state: "error", detail: message });
    post({ type: "history-error", key: ctx.key, message, retryInMs });
    if (!permanent) {
      ctx.retryTimer = setTimeout(() => {
        ctx.retryTimer = null;
        void loadHistory(ctx);
      }, retryInMs);
    }
  }
}

/** Buffer a reconnect to fill gaps, but never block an active stream on a routine refresh. */
async function backfill(ctx: StreamCtx, fallback = false): Promise<void> {
  if (!ctx.live || ctx.refreshing || !ctx.bars.length) return;
  ctx.refreshing = true;
  const lastReceipt = ctx.status.lastUpdateAt;
  const buffer = !fallback || !ctx.route || epochNow() >= ctx.bars.at(-1)!.t + TF_MS[ctx.ref.tf];
  if (buffer) ctx.live = false;
  // A newer socket update wins over both a late HTTP response and a failed request.
  const applicable = () => streams.get(ctx.key) === ctx && (buffer || ctx.status.lastUpdateAt === lastReceipt);
  if (!fallback && ctx.status.state === "live") setStatus(ctx, { state: "reconnecting", detail: "Checking for missed bars." });
  try {
    const since = Math.max(ctx.bank.lastCommittedTime, (ctx.bars[0] as Bar).t);
    // The public gateway caps incremental requests at 99 bars. After a long sleep
    // reload the current window instead of walking through obsolete pages.
    if (PUBLIC_LIVE && epochNow() - since >= 99 * TF_MS[ctx.ref.tf]) {
      restart(ctx);
      return;
    }
    const body = await candles(ctx.ref, { since: String(since), limit: String(PAGE) }, ctx.abort.signal);
    if (!applicable()) return;
    if (body.stale || /demo|fixture/i.test(body.source)) throw new Error("No current candles.");
    const rows = toBars(body.columns);
    if (!rows.length || rows.at(-1)!.t < ctx.bars.at(-1)!.t) throw new Error("No recent candles.");
    const events: BarEvent[] = rows.map((b) => (b.closed ? { kind: "close", bar: b, final: true } : { kind: "forming", bar: b }));
    const received = epochNow();
    deliver(ctx, events, received, null, true);
    ctx.asm?.seed(ctx.bars.slice(-3), ctx.maxSeq);
    if (ctx.route || !wsUrls.relay) {
      setStatus(ctx, {
        state: "polling", transport: "poll", delayed: body.delayed || !!ctx.inst?.delayed,
        cachedAt: null, lastUpdateAt: received, dataTime: null, detail: "Refreshing candles while waiting for the exchange stream.",
      });
    } else {
      setStatus(ctx, { state: freshExchangeEvent(ctx, received) ? "live" : "waiting", detail: "" });
    }
  } catch (error) {
    if (!applicable()) return;
    if (error instanceof HttpError && error.status === 413) {
      restart(ctx);
      return;
    }
    // Keep the current chart and subscription on a failed refresh. In particular,
    // a temporary HTTP outage must not discard trades received during the request.
    setStatus(ctx, { state: "stale", detail: "Candle refresh failed. Retrying." });
  } finally {
    ctx.refreshing = false;
    if (buffer && streams.get(ctx.key) === ctx) {
      ctx.live = true;
      replayRaw(ctx);
      const buffered = ctx.buffer;
      ctx.buffer = [];
      for (const b of buffered) deliver(ctx, b.ev, b.recvAt, b.exchTs, true);
    }
  }
}

if (!SNAPSHOT_ONLY) {
  setInterval(() => {
    const now = epochNow();
    for (const ctx of streams.values()) {
      if (!ctx.live || (!ctx.route && wsUrls.relay)) continue;
      if (ctx.status.state !== "live" || Math.abs(exchangeAge(ctx, now)) > FALLBACK_AFTER_MS) void backfill(ctx, true);
    }
  }, 5_000);
}

/** Change the indicator set on a loaded stream: recompute the bank over the stored bars and resend. */
function setSpecs(ctx: StreamCtx, specs: IndicatorSpec[]): void {
  ctx.specs = specs;
  ctx.bank = new IndicatorBank(specs);
  if (!ctx.bars.length) return; // applied when history arrives, including during a refresh
  const meta = lastMeta.get(ctx.key);
  if (meta) snapshot(ctx, meta, 0, true);
}

async function loadOlder(ctx: StreamCtx, n: number): Promise<void> {
  if (ctx.loadingOlder || !ctx.hasMore || !ctx.bars.length || !ctx.live) {
    post({ type: "older-done", key: ctx.key, added: 0, hasMore: ctx.hasMore });
    return;
  }
  ctx.loadingOlder = true;
  try {
    const first = (ctx.bars[0] as Bar).t;
    const limit = Math.min(PAGE, n, MAX_BARS - ctx.bars.length);
    if (limit <= 0 || first <= 0) {
      ctx.hasMore = false;
      post({ type: "older-done", key: ctx.key, added: 0, hasMore: false });
      return;
    }
    const body = await candles(ctx.ref, { limit: String(limit), end: String(first - 1) }, ctx.abort.signal);
    if (streams.get(ctx.key) !== ctx) return;
    const older = toBars(body.columns).filter((b) => b.t < (ctx.bars[0] as Bar).t);
    ctx.hasMore = body.has_more && older.length > 0 && ctx.bars.length + older.length < MAX_BARS;
    if (older.length) {
      ctx.bars = [...older, ...ctx.bars];
      // Prepending changes indicator warm-up, so the bank is recomputed once (O(N), off-tick).
      snapshot(ctx, lastMeta.get(ctx.key) ?? { source: body.source, delayed: body.delayed, stale: body.stale, fetchedAt: body.fetched_at }, older.length);
    }
    post({ type: "older-done", key: ctx.key, added: older.length, hasMore: ctx.hasMore });
  } catch (e) {
    if (streams.get(ctx.key) !== ctx) return;
    post({ type: "older-done", key: ctx.key, added: 0, hasMore: ctx.hasMore, error: e instanceof Error ? e.message : String(e) });
  } finally {
    ctx.loadingOlder = false;
  }
}

// ---- stream lifecycle ------------------------------------------------------------------------

function openStream(ref: StreamRef, specs: IndicatorSpec[], historyBars: number): void {
  const key = streamKey(ref);
  closeStream(key);
  const ctx: StreamCtx = {
    key,
    ref,
    specs,
    historyBars: Math.max(50, Math.min(MAX_BARS, historyBars)),
    inst: null,
    route: null,
    bank: new IndicatorBank(specs),
    patterns: new PatternSuite(),
    ew: new EwEngine(),
    asm: null,
    bars: [],
    live: false,
    refreshing: false,
    buffer: [],
    maxSeq: -1,
    abort: new AbortController(),
    retryTimer: null,
    attempt: 0,
    hasMore: true,
    loadingOlder: false,
    status: { key, transport: "direct", state: "loading", delayed: false, lastUpdateAt: null, dataTime: null, detail: "" },
    remoteState: null,
  };
  streams.set(key, ctx);
  post({ type: "stream-status", status: { ...ctx.status } });
  void loadHistory(ctx);
}

function restart(ctx: StreamCtx): void {
  openStream(ctx.ref, ctx.specs, Math.max(ctx.historyBars, Math.min(ctx.bars.length, MAX_BARS)));
}

function closeStream(key: string): void {
  const ctx = streams.get(key);
  if (!ctx) return;
  ctx.abort.abort();
  if (ctx.retryTimer) clearTimeout(ctx.retryTimer);
  streams.delete(key);
  rawBuffers.delete(key);
  lastMeta.delete(key);
  syncSockets();
}

// ---- watchlist quotes --------------------------------------------------------------------------

function setTickers(items: WatchRef[]): void {
  tickerItems.clear();
  for (const w of items) tickerItems.set(instrumentKey(w.venue, w.symbol), w);
  syncSockets();
}

// Network changes: workers receive online/offline events too.
const allSockets = (): ManagedSocket[] => [...sockets.values(), ...(relay ? [relay] : [])];
globalThis.addEventListener?.("offline", () => allSockets().forEach((s) => s.markOffline()));
globalThis.addEventListener?.("online", () => allSockets().forEach((s) => s.kick()));

scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  // Dedicated workers normally receive an empty origin.
  if (ev.origin && ev.origin !== globalThis.location?.origin) return;
  const m = ev.data;
  switch (m.type) {
    case "configure":
      wsUrls = m.wsUrls;
      if (process.env.NEXT_PUBLIC_APP_MODE === "demo") break;
      void syncClock();
      setInterval(() => void syncClock(), 300_000);
      break;
    case "open":
      openStream(m.ref, m.specs, m.historyBars);
      break;
    case "refresh-snapshot": {
      const ctx = streams.get(m.key);
      const meta = lastMeta.get(m.key);
      if (ctx?.live && meta) snapshot(ctx, meta, 0, true);
      break;
    }
    case "volume-profile": {
      const ctx = streams.get(m.key);
      if (!ctx) break;
      if (!m.range) {
        delete ctx.profileTrades;
        break;
      }
      const supported = ctx.route !== null;
      if (supported) ctx.profileTrades ??= [];
      post({
        type: "volume-profile", key: m.key, range: m.range, supported,
        bins: volumeProfile(ctx.profileTrades ?? [], m.range.from, m.range.to),
      });
      break;
    }
    case "close":
      closeStream(m.key);
      break;
    case "load-older": {
      const ctx = streams.get(m.key);
      if (ctx) void loadOlder(ctx, m.bars);
      break;
    }
    case "set-specs": {
      const ctx = streams.get(m.key);
      if (ctx) setSpecs(ctx, m.specs);
      break;
    }
    case "tickers":
      setTickers(m.items);
      break;
  }
};
