"use client";

import type { IndicatorSpec } from "@insightaxis/indicators";
import { create } from "zustand";
import { API_URL, BINANCE_WS_URL } from "../config";
import { streamKey, type FeedStatus, type FromWorker, type StreamRef, type Ticker, type ToWorker } from "./types";

export type SnapshotMsg = Extract<FromWorker, { type: "snapshot" }>;
export type UpdatesMsg = Extract<FromWorker, { type: "updates" }>;
export type HistoryErrorMsg = Extract<FromWorker, { type: "history-error" }>;

export interface StreamHandlers {
  onSnapshot(m: SnapshotMsg): void;
  onUpdates(m: UpdatesMsg): void;
  onHistoryError(m: HistoryErrorMsg): void;
}

interface MarketState {
  feed: FeedStatus | null;
  tickers: Record<string, Ticker>;
}

/** Low-frequency market state for React (feed badge, watchlist). Bars never go through here. */
export const useMarketStore = create<MarketState>(() => ({ feed: null, tickers: {} }));

class MarketClient {
  private readonly worker: Worker;
  private readonly handlers = new Map<string, StreamHandlers>();

  constructor() {
    this.worker = new Worker(new URL("./market.worker.ts", import.meta.url), { type: "module", name: "market" });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.dispatch(ev.data);
    this.send({ type: "configure", apiUrl: API_URL, binanceWsUrl: BINANCE_WS_URL });
  }

  open(ref: StreamRef, specs: IndicatorSpec[], historyLimit: number, h: StreamHandlers): () => void {
    const key = streamKey(ref);
    this.handlers.set(key, h);
    this.send({ type: "open", ref, specs, historyLimit });
    return () => {
      if (this.handlers.get(key) === h) {
        this.handlers.delete(key);
        this.send({ type: "close", key });
      }
    };
  }

  setTickers(symbols: string[]): void {
    this.send({ type: "tickers", symbols });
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
      case "history-error":
        this.handlers.get(m.key)?.onHistoryError(m);
        break;
      case "feed":
        useMarketStore.setState({ feed: m.status });
        break;
      case "tickers":
        useMarketStore.setState((s) => {
          const next = { ...s.tickers };
          for (const t of m.tickers) next[t.symbol] = t;
          return { tickers: next };
        });
        break;
    }
  }
}

let singleton: MarketClient | null = null;

/** One worker and one exchange connection per tab, shared by every chart and list. */
export function getMarketClient(): MarketClient {
  singleton ??= new MarketClient();
  return singleton;
}
