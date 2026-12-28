"use client";

import type { IndicatorSpec } from "@insightaxis/indicators";
import { create } from "zustand";
import { API_URL, PUBLIC_LIVE, WS_URLS } from "../config";
import type { BookReading } from "./book";
import {
  instrumentKey,
  streamKey,
  type ClockStatus,
  type FeedStatus,
  type FromWorker,
  type StreamRef,
  type StreamStatus,
  type Ticker,
  type ToWorker,
  type WatchRef,
} from "./types";

export type SnapshotMsg = Extract<FromWorker, { type: "snapshot" }>;
export type UpdatesMsg = Extract<FromWorker, { type: "updates" }>;
export type PatternsMsg = Extract<FromWorker, { type: "patterns" }>;
export type EwMsg = Extract<FromWorker, { type: "ew" }>;
export type HistoryErrorMsg = Extract<FromWorker, { type: "history-error" }>;
export type OlderDoneMsg = Extract<FromWorker, { type: "older-done" }>;
export type VolumeProfileMsg = Extract<FromWorker, { type: "volume-profile" }>;

export interface StreamHandlers {
  onSnapshot(m: SnapshotMsg): void;
  onUpdates(m: UpdatesMsg): void;
  onPatterns?(m: PatternsMsg): void;
  onEw?(m: EwMsg): void;
  onHistoryError(m: HistoryErrorMsg): void;
  onOlderDone?(m: OlderDoneMsg): void;
  onVolumeProfile?(m: VolumeProfileMsg): void;
}

/** Latest order-book reading per stream, with the readings of the last few minutes (live only; no history exists). */
export interface BookState {
  reading: BookReading;
  at: number;
  /** One reading per second since the page connected, newest last (at most 300). */
  series: number[];
}

interface MarketState {
  books: Record<string, BookState>;
  feeds: Record<string, FeedStatus>;
  streams: Record<string, StreamStatus>;
  tickers: Record<string, Ticker>;
  clock: ClockStatus | null;
}

/** Low-frequency market state for React (badges, watchlist). Bars never go through here. */
export const useMarketStore = create<MarketState>(() => ({ books: {}, feeds: {}, streams: {}, tickers: {}, clock: null }));

class MarketClient {
  private readonly worker: Worker;
  private readonly handlers = new Map<string, Set<StreamHandlers>>();
  private readonly tickerSubscriptions = new Set<readonly WatchRef[]>();

  constructor() {
    this.worker = PUBLIC_LIVE && process.env.NODE_ENV === "production"
      ? new Worker("/market-feed.js", { type: "module", name: "market" })
      : new Worker(new URL("./market.worker.ts", import.meta.url), { type: "module", name: "market" });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.dispatch(ev.data);
    this.send({ type: "configure", apiUrl: API_URL, wsUrls: WS_URLS });
  }

  open(ref: StreamRef, specs: IndicatorSpec[], historyBars: number, h: StreamHandlers): () => void {
    const key = streamKey(ref);
    const existing = this.handlers.get(key);
    const listeners = existing ?? new Set<StreamHandlers>();
    listeners.add(h);
    this.handlers.set(key, listeners);
    if (existing) this.send({ type: "refresh-snapshot", key });
    else this.send({ type: "open", ref, specs, historyBars });
    return () => {
      if (listeners.delete(h) && listeners.size === 0) {
        this.handlers.delete(key);
        this.send({ type: "close", key });
      }
    };
  }

  setSpecs(key: string, specs: IndicatorSpec[]): void {
    this.send({ type: "set-specs", key, specs });
  }

  loadOlder(key: string, bars: number): void {
    this.send({ type: "load-older", key, bars });
  }

  volumeProfile(key: string, range: { from: number; to: number } | null): void {
    this.send({ type: "volume-profile", key, range });
  }

  watchTickers(items: readonly WatchRef[]): () => void {
    const subscription = [...items];
    this.tickerSubscriptions.add(subscription);
    this.syncTickers();
    return () => {
      this.tickerSubscriptions.delete(subscription);
      this.syncTickers();
    };
  }

  private syncTickers(): void {
    const symbols = new Map<string, WatchRef>();
    for (const items of this.tickerSubscriptions) {
      for (const item of items) symbols.set(instrumentKey(item.venue, item.symbol), item);
    }
    this.send({ type: "tickers", items: [...symbols.values()] });
  }

  private send(m: ToWorker): void {
    this.worker.postMessage(m);
  }

  private dispatch(m: FromWorker): void {
    switch (m.type) {
      case "snapshot":
        this.handlers.get(m.key)?.forEach((h) => h.onSnapshot(m));
        break;
      case "updates":
        this.handlers.get(m.key)?.forEach((h) => h.onUpdates(m));
        break;
      case "ew":
        this.handlers.get(m.key)?.forEach((h) => h.onEw?.(m));
        break;
      case "patterns":
        this.handlers.get(m.key)?.forEach((h) => h.onPatterns?.(m));
        break;
      case "history-error":
        this.handlers.get(m.key)?.forEach((h) => h.onHistoryError(m));
        break;
      case "older-done":
        this.handlers.get(m.key)?.forEach((h) => h.onOlderDone?.(m));
        break;
      case "volume-profile":
        this.handlers.get(m.key)?.forEach((h) => h.onVolumeProfile?.(m));
        break;
      case "book":
        useMarketStore.setState((s) => {
          const prev = s.books[m.key];
          const sameSecond = prev && Math.floor(prev.at / 1000) === Math.floor(m.at / 1000);
          const series = sameSecond ? (prev?.series ?? []) : [...(prev?.series ?? []), m.reading.obi].slice(-300);
          return { books: { ...s.books, [m.key]: { reading: m.reading, at: m.at, series } } };
        });
        break;
      case "feed":
        useMarketStore.setState((s) => ({ feeds: { ...s.feeds, [m.status.id]: m.status } }));
        break;
      case "stream-status":
        useMarketStore.setState((s) => ({ streams: { ...s.streams, [m.status.key]: m.status } }));
        break;
      case "clock":
        useMarketStore.setState({ clock: m.status });
        break;
      case "tickers":
        useMarketStore.setState((s) => {
          const next = { ...s.tickers };
          for (const t of m.tickers) {
            const previous = next[t.key];
            if (!previous || previous.eventTime <= t.eventTime) next[t.key] = t;
          }
          return { tickers: next };
        });
        break;
    }
  }
}

let singleton: MarketClient | null = null;

/** One worker per tab, shared by every chart and list. */
export function getMarketClient(): MarketClient {
  singleton ??= new MarketClient();
  return singleton;
}
