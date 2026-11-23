"use client";

import { useEffect, useState } from "react";
import { useMarketStore } from "@/lib/market/client";
import { epochNow, type StreamStatus } from "@/lib/market/types";

const VENUE_LABEL: Record<string, string> = {
  binance: "Binance",
  bybit: "Bybit",
  coinbase: "Coinbase",
  okx: "OKX",
  gate: "Gate",
  yahoo: "Yahoo Finance",
};
export const venueLabel = (v: string): string => VENUE_LABEL[v] ?? v;

function label(s: StreamStatus | undefined): { text: string; state: string } {
  if (!s) return { text: "Loading", state: "planned" };
  switch (s.state) {
    case "loading":
      return { text: "Loading", state: "planned" };
    case "waiting":
      return { text: s.delayed ? "Awaiting delayed feed" : "Awaiting exchange update", state: "planned" };
    case "live":
      if (s.delayed) return { text: "Delayed feed", state: "delayed" };
      if (s.transport === "poll") return { text: "Polling", state: "planned" };
      return { text: s.transport === "relay" ? "Live · relay" : "Live", state: "live" };
    case "closed":
      return { text: "Market closed", state: "delayed" };
    case "stale":
      return { text: "Stale", state: "stale" };
    case "reconnecting":
      return { text: "Reconnecting", state: "reconnecting" };
    case "error":
      return { text: "Feed unavailable", state: "error" };
  }
}

const TRANSPORT_TEXT = {
  direct: "browser-direct exchange WebSocket",
  relay: "exchange stream via the InsightAxis relay",
  poll: "free delayed source, polled by the InsightAxis relay",
} as const;

/** Data-freshness badge for one charted stream. */
export function StreamBadge({ streamKey, venue }: { streamKey: string; venue: string }) {
  const s = useMarketStore((st) => st.streams[streamKey]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow(epochNow()), 1000);
    return () => clearInterval(id);
  }, []);
  const { text, state } = label(s);
  const age = s?.lastUpdateAt && now ? Math.max(0, (now - s.lastUpdateAt) / 1000) : null;
  const title = [
    `${venueLabel(venue)}: ${s ? TRANSPORT_TEXT[s.transport] : "connecting"}`,
    s?.delayed ? "data may be delayed by the provider" : null,
    s?.dataTime ? `exchange event ${new Date(s.dataTime).toLocaleTimeString()}` : null,
    age !== null ? `last update ${age < 60 ? `${age.toFixed(1)} s` : `${Math.round(age / 60)} min`} ago` : null,
    s?.detail || null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="badge" data-state={state} title={title} role="status" aria-label={`${venueLabel(venue)} feed: ${text}`}>
      <span className="dot" aria-hidden="true" />
      {text}
    </span>
  );
}

/** Shown only when the browser clock and the exchange clock disagree by more than a second. */
export function ClockSkewBadge({ venue }: { venue: string }) {
  const clock = useMarketStore((s) => s.clock);
  const off = clock?.venueOffsetMs[venue] ?? null;
  if (off === null || off === undefined || Math.abs(off) <= 1000) return null;
  const secs = (off / 1000).toFixed(1);
  return (
    <span
      className="badge"
      data-state="stale"
      title={`Your clock differs from ${venueLabel(venue)}'s by ${secs} s (exchange minus local). Latency figures are corrected for it.`}
    >
      Clock {off > 0 ? "+" : ""}
      {secs} s
    </span>
  );
}
