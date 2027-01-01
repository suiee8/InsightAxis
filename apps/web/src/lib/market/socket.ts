import { epochNow, type FeedState, type FeedStatus, type Transport } from "./types";

export interface SocketHandlers {
  onMessage(data: string, recvAt: number): void;
  onStatus(status: FeedStatus): void;
  /** Called after a reconnect (not the first connect) once the socket is open again. */
  onReconnected?(): void;
}

export interface SocketProtocol {
  id: string;
  url(base: string, streams: string[]): string;
  streamsInUrl: boolean;
  subscribe(streams: string[], id: number): string[];
  unsubscribe(streams: string[], id: number): string[];
  heartbeat?: { everyMs: number; message: string | (() => string) };
  controlSpacingMs: number;
}

const STALE_AFTER_MS = 6_000;
const RECONNECT_AFTER_SILENCE_MS = 25_000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 30_000;
const STABLE_AFTER_MS = 30_000;

/**
 * One WebSocket connection with a set of desired streams. Reconnects with exponential backoff
 * and full jitter, resubscribes on reconnect, sends the venue's heartbeat, flags the feed
 * stale after a silence and forces a reconnect after a longer one.
 */
export class ManagedSocket {
  private ws: WebSocket | null = null;
  private wanted = new Set<string>();
  private active = new Set<string>();
  private attempt = 0;
  private everConnected = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private controlQueue: string[] = [];
  private controlTimer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private lagSamples: number[] = [];
  private lagOffset = 0;
  private status: FeedStatus;

  constructor(
    private readonly protocol: SocketProtocol,
    private readonly baseUrl: string,
    private readonly handlers: SocketHandlers,
    transport: Transport | "relay" = "direct",
  ) {
    this.status = {
      id: protocol.id,
      transport,
      state: "idle",
      url: baseUrl,
      lastMessageAt: null,
      connectedAt: null,
      reconnects: 0,
      lastError: null,
      exchToBrowserMs: null,
    };
  }

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  setStreams(streams: Iterable<string>): void {
    this.wanted = new Set(streams);
    if (this.wanted.size === 0) {
      this.shutdown();
      return;
    }
    if (!this.ws && !this.reconnectTimer) {
      this.connect();
      return;
    }
    if (this.isOpen) this.syncSubscriptions();
  }

  /** The network came back: reconnect now instead of waiting for the backoff or the watchdog. */
  kick(): void {
    if (this.wanted.size === 0) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.connect();
    } else if (this.ws && this.status.state !== "live") {
      // Possibly a half-open socket after the outage; replace it.
      this.status.lastError = "network changed";
      this.ws.close(4001, "network changed");
    }
  }

  /** The browser reports no network: show it, and let the next kick() reconnect. */
  markOffline(): void {
    if (this.wanted.size === 0) return;
    this.status.lastError = "browser is offline";
    this.setState("offline");
  }

  /** Send an application message (relay protocol). Dropped if the socket is not open. */
  send(msg: string): boolean {
    if (!this.isOpen) return false;
    this.ws?.send(msg);
    return true;
  }

  /**
   * Record event-to-receipt lag. `offsetMs` is the source clock minus the browser clock,
   * so the corrected lag is recv - event + offset.
   */
  noteLag(eventTime: number, recvAt: number, offsetMs: number | null): void {
    this.lagOffset = offsetMs ?? 0;
    this.lagSamples.push(recvAt - eventTime + this.lagOffset);
    if (this.lagSamples.length > 200) this.lagSamples.splice(0, this.lagSamples.length - 200);
  }

  private connect(): void {
    this.clearTimers();
    const initial = [...this.wanted];
    const url = this.protocol.url(this.baseUrl, initial);
    this.setState(this.everConnected ? "reconnecting" : "connecting");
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
      if (this.ws !== ws) return;
      this.active = this.protocol.streamsInUrl ? new Set(initial) : new Set();
      this.status.connectedAt = epochNow();
      this.status.lastMessageAt = epochNow();
      const reconnected = this.everConnected;
      this.everConnected = true;
      this.setState("live");
      this.syncSubscriptions();
      this.watchdog = setInterval(() => this.checkSilence(), 1000);
      const hb = this.protocol.heartbeat;
      if (hb) this.heartbeat = setInterval(() => this.send(typeof hb.message === "function" ? hb.message() : hb.message), hb.everyMs);
      if (reconnected) this.handlers.onReconnected?.();
    };
    ws.onmessage = (ev: MessageEvent<string>) => {
      if (this.ws !== ws) return;
      const recvAt = epochNow();
      this.status.lastMessageAt = recvAt;
      if (this.status.state !== "live") this.setState("live");
      if (this.status.connectedAt !== null && recvAt - this.status.connectedAt > STABLE_AFTER_MS) this.attempt = 0;
      this.handlers.onMessage(ev.data, recvAt);
    };
    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.status.lastError = "WebSocket error";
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
    if (remove.length) this.protocol.unsubscribe(remove, this.bump(remove.length)).forEach((m) => this.queueControl(m));
    if (add.length) this.protocol.subscribe(add, this.bump(add.length)).forEach((m) => this.queueControl(m));
    remove.forEach((s) => this.active.delete(s));
    add.forEach((s) => this.active.add(s));
  }

  private bump(n: number): number {
    const id = this.nextId;
    this.nextId += n;
    return id;
  }

  private queueControl(msg: string): void {
    this.controlQueue.push(msg);
    this.pumpControl();
  }

  private pumpControl(): void {
    if (this.controlTimer || !this.controlQueue.length) return;
    const msg = this.controlQueue.shift() as string;
    this.send(msg);
    this.controlTimer = setTimeout(() => {
      this.controlTimer = null;
      this.pumpControl();
    }, this.protocol.controlSpacingMs);
  }

  private checkSilence(): void {
    const quiet = epochNow() - (this.status.lastMessageAt ?? 0);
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

  private shutdown(): void {
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    this.active.clear();
    ws?.close(1000, "no subscriptions");
    this.setState("idle");
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.controlTimer) clearTimeout(this.controlTimer);
    this.controlTimer = null;
    this.controlQueue = [];
    this.reconnectTimer = null;
    this.watchdog = null;
    this.heartbeat = null;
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

// ---- relay protocol (backend WebSocket fan-out) ----------------------------------------------

/** Relay "streams" are stream keys; subscribe messages carry the parsed ref. */
export const relayProtocol: SocketProtocol = {
  id: "relay",
  url: (base) => `${base}/ws/v1/live`,
  streamsInUrl: false,
  subscribe: (keys) =>
    keys.map((k) => {
      const [venue, ...rest] = k.split(":");
      const tf = rest.pop();
      return JSON.stringify({ op: "subscribe", venue, symbol: rest.join(":"), tf });
    }),
  unsubscribe: (keys) => keys.map((id) => JSON.stringify({ op: "unsubscribe", id })),
  heartbeat: { everyMs: 15_000, message: () => JSON.stringify({ op: "ping", t: epochNow() }) },
  controlSpacingMs: 20,
};
