"use client";

import { create } from "zustand";

interface LiveQuote {
  key: string | null;
  last: number | null;
  set(key: string, last: number): void;
}

let pending: { key: string; last: number } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Last traded price of the charted stream, published at most every 100 ms for React. */
export const useLiveQuote = create<LiveQuote>((set) => ({
  key: null,
  last: null,
  set(key, last) {
    pending = { key, last };
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (pending) set(pending);
    }, 100);
  },
}));
