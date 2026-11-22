"use client";

import { useMarketStore } from "@/lib/market/client";
import { epochNow } from "@/lib/market/types";

const STALE_MS = 5000;

/**
 * Order-book imbalance of the best 10 levels, live only. Exchanges publish no past books, so the sparkline holds
 * one reading per second since this page connected. With no depth feed (other venues) or a feed that went quiet,
 * it shows a dash, never an old value.
 */
export function BookChip({ streamKey, hasDepth }: { streamKey: string; hasDepth: boolean }) {
  const book = useMarketStore((s) => s.books[streamKey]);
  const fresh = !!book && epochNow() - book.at < STALE_MS;
  if (!hasDepth) {
    return (
      <span title="This venue has no order-book feed in InsightAxis yet (Binance spot only).">
        book imbalance <b>n/a</b>
      </span>
    );
  }
  const v = fresh ? book.reading.obi : null;
  const pts = (book?.series ?? []).slice(-60);
  const path = pts.map((x, i) => `${(i / Math.max(1, pts.length - 1)) * 58 + 1},${7 - x * 6}`).join(" ");
  return (
    <span title="(bid size - ask size) / (bid size + ask size) over the best 10 levels. Live only: exchanges publish no book history, so this starts when you opened the page.">
      book imbalance{" "}
      <b>
        {v === null ? "—" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`}
        {v !== null ? (v > 0.1 ? " bid-heavy" : v < -0.1 ? " ask-heavy" : " balanced") : ""}
      </b>{" "}
      {pts.length > 1 ? (
        <svg width="60" height="14" viewBox="0 0 60 14" aria-hidden="true" style={{ verticalAlign: "middle" }}>
          <line x1="0" x2="60" y1="7" y2="7" stroke="rgba(255,255,255,0.15)" />
          <polyline points={path} fill="none" stroke="currentColor" strokeWidth="1" />
        </svg>
      ) : null}
    </span>
  );
}