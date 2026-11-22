import type { Level } from "./venues";

/** Levels on each side that enter the imbalance. */
export const BOOK_LEVELS = 10;

export interface BookReading {
  /** (bid size - ask size) / (bid size + ask size) over the best `levels` levels each side, in [-1, 1]. */
  obi: number;
  /** Total size on each side (base units). */
  bid: number;
  ask: number;
  levels: number;
}

/**
 * Order-book imbalance. +1 means all resting size is on the bid side, -1 all on the ask side, 0 balanced.
 * It is a snapshot of one moment, not history: exchanges publish no past books, so any series of it only
 * exists from the moment the page connected. Returns null for an empty or invalid book.
 */
export function imbalance(bids: readonly Level[], asks: readonly Level[], levels = BOOK_LEVELS): BookReading | null {
  const side = (rows: readonly Level[]): number => {
    let s = 0;
    for (const [, q] of rows.slice(0, levels)) {
      if (!Number.isFinite(q) || q < 0) return Number.NaN;
      s += q;
    }
    return s;
  };
  const bid = side(bids);
  const ask = side(asks);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid + ask <= 0) return null;
  return { obi: (bid - ask) / (bid + ask), bid, ask, levels: Math.min(levels, Math.max(bids.length, asks.length)) };
}