"use client";

import { useState } from "react";
import { BacktestPanel } from "./BacktestPanel";
import { ReplayPanel } from "./ReplayPanel";
import { useDashboard } from "@/lib/dashboard-store";
import { Icon } from "../icons";
import { venueLabel } from "../dashboard/FeedBadge";
import { EvidenceStatsPanel } from "@/components/evidence/EvidenceStatsPanel";

export function BacktestHub() {
  const [tab, setTab] = useState<"strategy" | "replay">("strategy");
  const selected = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);

  return (
    <div className="wrap backtest-wrap">
      {/* Header */}
      <section className="page-intro">
        <div className="kicker">
          <Icon name="cube" />
          Quantitative Testing
        </div>
        <h1 id="page-title" className="page-title" data-build="title">
          <span data-sample>Strategy</span> <em data-sample>backtesting</em>
        </h1>
      </section>

      {/* Market Focus & Mode Switcher HUD */}
      <div className="backtest-control-hub">
        <div className="bt-market-badge">
          <span className="bt-market-sym">{selected.symbol}</span>
          <span className="bt-market-venue">{venueLabel(selected.venue)}</span>
          <span className="dossier-tf">{tf.toUpperCase()}</span>
        </div>

        <div className="filter-list" role="tablist" aria-label="Backtest mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "strategy"}
            onClick={() => setTab("strategy")}
            className="bt-tab-btn"
          >
            <Icon name="trend" />
            Strategy Backtest
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "replay"}
            onClick={() => setTab("replay")}
            className="bt-tab-btn"
          >
            <Icon name="rotate" />
            Analyst Engine Replay
          </button>
        </div>
      </div>

      <EvidenceStatsPanel title="Backtest evidence" comparison />

      {/* Main Content View */}
      <div className="backtest-main-view">
        {tab === "strategy" ? <BacktestPanel /> : <ReplayPanel />}
      </div>
    </div>
  );
}
