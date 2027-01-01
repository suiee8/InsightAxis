"use client";

import { create } from "zustand";

interface LiveQuote {
  key: string | null;
  last: number | null;
  timestamp: number | null;
  set(key: string, last: number, timestamp: number | null): void;
  clear(key: string): void;
}

let pending: Pick<LiveQuote, "key" | "last" | "timestamp"> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Last traded price of the charted stream, published at most every 100 ms for React. */
export const useLiveQuote = create<LiveQuote>((set) => ({
  key: null,
  last: null,
  timestamp: null,
  set(key, last, timestamp) {
    pending = { key, last, timestamp };
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (pending) set(pending);
      pending = null;
    }, 100);
  },
  clear(key) {
    if (pending?.key === key) pending = null;
    set(state => state.key === key ? { key: null, last: null, timestamp: null } : state);
  },
}));
