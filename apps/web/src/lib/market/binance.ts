import type { Kline, Trade } from "./live-bar";
import { epochNow, type FeedState, type FeedStatus, type Ticker, type Timeframe } from "./types";

/** "BTC/USDT" -> "btcusdt" (Binance stream naming). */
export const binanceStreamSymbol = (symbol: string): string => symbol.replace("/", "").toLowerCase();

export const streamsFor = (symbol: string, tf: Timeframe): string[] => {
  const s = binanceStreamSymbol(symbol);
  return [`${s}@aggTrade`, `${s}@kline_${tf}`];
};

export const tickerStream = (symbol: string): string => `${binanceStreamSymbol(symbol)}@miniTicker`;

// ---- payload parsing (Binance sends numbers as strings) -------------------------------------

interface RawAggTrade {
  e: "aggTrade";
  E: number;
  s: string;
  p: string;
  q: string;
  f: number;
  l: number;
  T: number;
}
interface RawKline {
  e: "kline";
  E: number;
  s: string;
  k: { t: number; i: string; o: string; h: string; l: string; c: string; v: string; x: boolean; L: number };
}
interface RawMiniTicker {
  e: "24hrMiniTicker";
  E: number;
  s: string;
  c: string;
  o: string;
  h: string;
  l: string;
  v: string;
  q: string;
}

export type Parsed =
  | { kind: "trade"; sym: string; eventTime: number; trade: Trade }
  | { kind: "kline"; sym: string; eventTime: number; interval: string; kline: Kline }
  | { kind: "ticker"; sym: string; eventTime: number; ticker: Omit<Ticker, "symbol"> }
  | { kind: "other" };

const num = (s: string): number => Number.parseFloat(s);

export function parseCombined(raw: string): Parsed {
  const msg = JSON.parse(raw) as { stream?: string; data?: { e?: string } };
  const d = msg.data;
  if (!d || typeof d !== "object") return { kind: "other" };
  switch (d.e) {
    case "aggTrade": {
      const a = d as RawAggTrade;
      return {
        kind: "trade",
        sym: a.s.toLowerCase(),
        eventTime: a.E,
        trade: { p: num(a.p), q: num(a.q), f: a.f, l: a.l, T: a.T },
      };
    }
    case "kline": {
      const k = (d as RawKline).k;
      return {
        kind: "kline",
        sym: (d as RawKline).s.toLowerCase(),
        eventTime: (d as RawKline).E,
        interval: k.i,
        kline: { t: k.t, o: num(k.o), h: num(k.h), l: num(k.l), c: num(k.c), v: num(k.v), x: k.x, L: k.L },
      };
    }
    case "24hrMiniTicker": {
      const t = d as RawMiniTicker;
      return {
        kind: "ticker",
        sym: t.s.toLowerCase(),
        eventTime: t.E,
        ticker: {
          last: num(t.c),
          open: num(t.o),
          high: num(t.h),
          low: num(t.l),
          baseVolume: num(t.v),
          quoteVolume: num(t.q),
          eventTime: t.E,
        },
      };
    }
    default:
      return { kind: "other" };
  }
}

// ---- connection ------------------------------------------------------------------------------

export interface SocketHandlers {
  onMessage(data: string, recvAt: number): void;
  onStatus(status: FeedStatus): void;
}

const STALE_AFTER_MS = 6_000;
const RECONNECT_AFTER_SILENCE_MS = 20_000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 30_000;
const STABLE_AFTER_MS = 30_000;
/** Binance allows 5 incoming control messages per second per connection. */
const CONTROL_SPACING_MS = 250;

/**
 * One combined-stream connection to Binance's public market-data WebSocket.
 * Reconnects with exponential backoff and full jitter; resubscribes on reconnect;
 * flags the feed stale after a silence and forces a reconnect after a longer one.
 */
export class BinanceSocket {
  private ws: WebSocket | null = null;
  private wanted = new Set<string>();
  private active = new Set<string>();
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private controlQueue: string[] = [];
  private controlTimer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private lagSamples: number[] = [];
  private status: FeedStatus;

  constructor(
    private readonly baseUrl: string,
    private readonly handlers: SocketHandlers,
  ) {
    this.status = {
      venue: "binance",
      transport: "direct",
      state: "idle",
      url: baseUrl,
      lastMessageAt: null,
      connectedAt: null,
      reconnects: 0,
      lastError: null,
      exchToBrowserMs: null,
    };
  }

  setStreams(streams: Iterable<string>): void {
    this.wanted = new Set(streams);
    if (this.wanted.size === 0) {
      this.shutdown("idle");
      return;
    }
    if (!this.ws && !this.reconnectTimer) {
      this.connect();
      return;
    }
    if (this.ws?.readyState === WebSocket.OPEN) this.syncSubscriptions();
  }

  /** Record exchange-event-to-receipt lag (includes any clock offset between the two machines). */
  noteLag(eventTime: number, recvAt: number): void {
    this.lagSamples.push(recvAt - eventTime);
    if (this.lagSamples.length > 200) this.lagSamples.splice(0, this.lagSamples.length - 200);
  }

  private connect(): void {
    this.clearTimers();
    const initial = [...this.wanted];
    const url = `${this.baseUrl}/stream?streams=${initial.join("/")}`;
    this.setState(this.status.reconnects > 0 ? "reconnecting" : "connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      this.status.lastError = String(e);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.active = new Set(initial);
      this.status.connectedAt = epochNow();
      this.status.lastMessageAt = epochNow();
      this.setState("live");
      this.syncSubscriptions();
      this.watchdog = setInterval(() => this.checkSilence(), 1000);
    };
    ws.onmessage = (ev: MessageEvent<string>) => {
      const recvAt = epochNow();
      this.status.lastMessageAt = recvAt;
      if (this.status.state !== "live") this.setState("live");
      if (this.status.connectedAt !== null && recvAt - this.status.connectedAt > STABLE_AFTER_MS) this.attempt = 0;
      this.handlers.onMessage(ev.data, recvAt);
    };
    ws.onerror = () => {
      this.status.lastError = "WebSocket error (see browser console for details)";
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.active.clear();
      if (ev.code !== 1000) this.status.lastError = `closed: code ${ev.code}${ev.reason ? ` ${ev.reason}` : ""}`;
      if (this.wanted.size > 0) this.scheduleReconnect();
      else this.setState("idle");
    };
  }

  private syncSubscriptions(): void {
    const add = [...this.wanted].filter((s) => !this.active.has(s));
    const remove = [...this.active].filter((s) => !this.wanted.has(s));
    if (remove.length) this.queueControl("UNSUBSCRIBE", remove);
    if (add.length) this.queueControl("SUBSCRIBE", add);
    remove.forEach((s) => this.active.delete(s));
    add.forEach((s) => this.active.add(s));
  }

  private queueControl(method: "SUBSCRIBE" | "UNSUBSCRIBE", params: string[]): void {
    this.controlQueue.push(JSON.stringify({ method, params, id: this.nextId++ }));
    this.pumpControl();
  }

  private pumpControl(): void {
    if (this.controlTimer || !this.controlQueue.length) return;
    const msg = this.controlQueue.shift() as string;
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(msg);
    this.controlTimer = setTimeout(() => {
      this.controlTimer = null;
      this.pumpControl();
    }, CONTROL_SPACING_MS);
  }

  private checkSilence(): void {
    const last = this.status.lastMessageAt ?? 0;
    const quiet = epochNow() - last;
    if (quiet > RECONNECT_AFTER_SILENCE_MS) {
      this.status.lastError = `no data for ${Math.round(quiet / 1000)} s`;
      this.ws?.close(4000, "silence");
      return;
    }
    if (quiet > STALE_AFTER_MS && this.status.state === "live") this.setState("stale");
    this.emit();
  }

  private scheduleReconnect(): void {
    this.clearTimers();
    this.status.reconnects++;
    const cap = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** this.attempt);
    const delay = cap / 2 + Math.random() * (cap / 2);
    this.attempt++;
    this.setState(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "reconnecting");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.wanted.size > 0) this.connect();
    }, delay);
  }

  private shutdown(state: FeedState): void {
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    this.active.clear();
    ws?.close(1000, "no subscriptions");
    this.setState(state);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.reconnectTimer = null;
    this.watchdog = null;
  }

  private setState(state: FeedState): void {
    this.status.state = state;
    this.emit();
  }

  private emit(): void {
    const s = [...this.lagSamples].sort((a, b) => a - b);
    this.status.exchToBrowserMs = s.length ? (s[Math.floor(s.length / 2)] as number) : null;
    this.handlers.onStatus({ ...this.status });
  }
}
