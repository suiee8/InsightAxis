"use client";

import { useState } from "react";
import { TimeZoneSelect } from "@/components/TimeZoneSelect";
import { IntentLink } from "@/components/IntentLink";
import { PUBLIC_LIVE, PUBLIC_MODE } from "@/lib/config";
import { useDashboard } from "@/lib/dashboard-store";
import { streamKey } from "@/lib/market/types";
import { BarReplay } from "./BarReplay";
import { ChartPanel } from "./ChartPanel";
import { StreamBadge } from "./FeedBadge";

export function ChartWorkspace() {
  const selected = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const [replay, setReplay] = useState(false);
  const stream = { venue: selected.venue, symbol: selected.symbol, tf };

  return (
    <div className="chart-workspace">
      <div className="chart-layout filter-list" role="group" aria-label="Chart mode">
        <button type="button" aria-pressed={!replay} onClick={() => setReplay(false)}>
          {PUBLIC_MODE === "demo" && !PUBLIC_LIVE ? "Snapshot chart" : "Chart"}
        </button>
        <button type="button" aria-pressed={replay} onClick={() => setReplay(true)}>Bar replay</button>
        <IntentLink className="button mini-btn" href="/trading/grid">Four charts</IntentLink>
        <TimeZoneSelect />
        {!replay && <StreamBadge streamKey={streamKey(stream)} venue={selected.venue} />}
      </div>
      {replay ? <BarReplay key={streamKey(stream)} {...stream} /> : <ChartPanel key={streamKey(stream)} />}
    </div>
  );
}
