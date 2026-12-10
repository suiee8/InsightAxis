"use client";

import { PageTitle } from "@/components/PageTitle";
import { useState } from "react";
import { BacktestPanel } from "./BacktestPanel";
import { ReplayPanel } from "./ReplayPanel";
import { useDashboard } from "@/lib/dashboard-store";
import { venueLabel } from "../dashboard/FeedBadge";
import { EvidenceStatsPanel } from "@/components/evidence/EvidenceStatsPanel";

export function BacktestHub() {
  const [tab, setTab] = useState<"strategy" | "replay">("strategy");
  const selected = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);

  return (
    <div className="wrap backtest-wrap">
      <section className="page-intro">
        <PageTitle id="page-title" primary="Strategy" accent="backtests" />
        <p>Test strategy rules or replay analyst verdicts on historical candles.</p>
      </section>

      {/* Market Focus & Mode Switcher HUD */}
      <div className="backtest-control-hub">
        <div className="bt-market-badge">
          <span className="bt-market-sym">{selected.symbol}</span>
          <span className="bt-market-venue">{venueLabel(selected.venue)}</span>
          <span className="dossier-tf">{tf.toUpperCase()}</span>
        </div>

        <div className="filter-list" role="group" aria-label="Backtest mode">
          <button
            type="button"
            aria-pressed={tab === "strategy"}
            onClick={() => setTab("strategy")}
            className="bt-tab-btn"
          >
            Strategy backtest
          </button>
          <button
            type="button"
            aria-pressed={tab === "replay"}
            onClick={() => setTab("replay")}
            className="bt-tab-btn"
          >
            Analyst engine replay
          </button>
        </div>
      </div>

      <div className="backtest-main-view">
        {tab === "strategy" ? <BacktestPanel /> : <ReplayPanel />}
      </div>
      <EvidenceStatsPanel title="Backtest evidence" comparison />
    </div>
  );
}
