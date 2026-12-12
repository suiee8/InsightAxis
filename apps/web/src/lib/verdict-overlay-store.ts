"use client";

import { create } from "zustand";
import type { OverlayGroup, OverlayItem } from "@insightaxis/agent";

/**
 * The overlay of the verdict on screen. It belongs to one market and timeframe: the chart draws it only while the
 * selected chart matches `key`. Visibility choices are per session (not stored).
 */
interface OverlayState {
  key: string | null;
  items: OverlayItem[];
  from: number;
  on: boolean;
  hidden: string[];
  show(key: string, items: OverlayItem[], from: number): void;
  append(key: string, items: OverlayItem[]): void;
  clear(): void;
  setOn(on: boolean): void;
  toggleItem(id: string): void;
  setGroup(group: OverlayGroup, visible: boolean): void;
}

export const useVerdictOverlay = create<OverlayState>()((set) => ({
  key: null,
  items: [],
  from: 0,
  on: true,
  hidden: [],
  show: (key, items, from) => set({ key, items, from, hidden: [] }),
  append: (key, items) => set(s => s.key === key ? {
    items: [...s.items, ...items], hidden: [...s.hidden, ...items.filter(item => item.group === "paper").map(item => item.id)],
  } : s),
  clear: () => set({ key: null, items: [], from: 0, hidden: [] }),
  setOn: (on) => set({ on }),
  toggleItem: (id) => set((s) => ({ hidden: s.hidden.includes(id) ? s.hidden.filter((h) => h !== id) : [...s.hidden, id] })),
  setGroup: (group, visible) =>
    set((s) => {
      const ids = s.items.filter((i) => i.group === group).map((i) => i.id);
      return { hidden: visible ? s.hidden.filter((h) => !ids.includes(h)) : [...new Set([...s.hidden, ...ids])] };
    }),
}));

/** The key the overlay store uses for a chart. */
export const overlayKey = (venue: string, symbol: string, tf: string): string => `${venue}|${symbol}|${tf}`;
