"use client";

import type { IndicatorSpec } from "@insightaxis/indicators";
import { create } from "zustand";
import { API_URL, WS_URLS } from "../config";
import {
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
export type HistoryErrorMsg = Extract<FromWorker, { type: "history-error" }>;
export type OlderDoneMsg = Extract<FromWorker, { type: "older-done" }>;

export interface StreamHandlers {
  onSnapshot(m: SnapshotMsg): void;
  onUpdates(m: UpdatesMsg): void;
  onPatterns?(m: PatternsMsg): void;
  onHistoryError(m: HistoryErrorMsg): void;
  onOlderDone?(m: OlderDoneMsg): void;
}

interface MarketState {
  feeds: Record<string, FeedStatus>;
  streams: Record<string, StreamStatus>;
  tickers: Record<string, Ticker>;
  clock: ClockStatus | null;
}

/** Low-frequency market state for React (badges, watchlist). Bars never go through here. */
export const useMarketStore = create<MarketState>(() => ({ feeds: {}, streams: {}, tickers: {}, clock: null }));

class MarketClient {
  private readonly worker: Worker;
  private readonly handlers = new Map<string, StreamHandlers>();

  constructor() {
    this.worker = new Worker(new URL("./market.worker.ts", import.meta.url), { type: "module", name: "market" });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.dispatch(ev.data);
    this.send({ type: "configure", apiUrl: API_URL, wsUrls: WS_URLS });
  }

  open(ref: StreamRef, specs: IndicatorSpec[], historyBars: number, h: StreamHandlers): () => void {
    const key = streamKey(ref);
    this.handlers.set(key, h);
    this.send({ type: "open", ref, specs, historyBars });
    return () => {
      if (this.handlers.get(key) === h) {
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

  setTickers(items: WatchRef[]): void {
    this.send({ type: "tickers", items });
  }

  private send(m: ToWorker): void {
    this.worker.postMessage(m);
  }

  private dispatch(m: FromWorker): void {
    switch (m.type) {
      case "snapshot":
        this.handlers.get(m.key)?.onSnapshot(m);
        break;
      case "updates":
        this.handlers.get(m.key)?.onUpdates(m);
        break;
      case "patterns":
        this.handlers.get(m.key)?.onPatterns?.(m);
        break;
      case "history-error":
        this.handlers.get(m.key)?.onHistoryError(m);
        break;
      case "older-done":
        this.handlers.get(m.key)?.onOlderDone?.(m);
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
          for (const t of m.tickers) next[t.key] = t;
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
