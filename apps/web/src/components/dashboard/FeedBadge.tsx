"use client";

import { useEffect, useState } from "react";
import { useMarketStore } from "@/lib/market/client";
import { epochNow, type FeedState } from "@/lib/market/types";

const LABEL: Record<FeedState, string> = {
  idle: "Idle",
  connecting: "Connecting",
  live: "Live",
  stale: "Stale",
  reconnecting: "Reconnecting",
  offline: "Offline",
};

/** Data-freshness badge for the browser-direct exchange feed. */
export function FeedBadge() {
  const feed = useMarketStore((s) => s.feed);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow(epochNow()), 1000);
    return () => clearInterval(id);
  }, []);
  const state: FeedState = feed?.state ?? "connecting";
  const age = feed?.lastMessageAt && now ? Math.max(0, (now - feed.lastMessageAt) / 1000) : null;
  const title = [
    `Binance public WebSocket, ${feed?.transport === "relay" ? "via backend relay" : "browser-direct"}`,
    age !== null ? `last message ${age.toFixed(1)} s ago` : null,
    feed?.reconnects ? `${feed.reconnects} reconnect${feed.reconnects === 1 ? "" : "s"}` : null,
    feed?.lastError ? `last error: ${feed.lastError}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="badge" data-state={state} title={title} role="status" aria-label={`Binance feed: ${LABEL[state]}`}>
      <span className="dot" aria-hidden="true" />
      {LABEL[state]}
    </span>
  );
}
