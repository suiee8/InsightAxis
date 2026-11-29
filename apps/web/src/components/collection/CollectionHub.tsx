"use client";

import { useCallback, useEffect, useState } from "react";
import { LedgerView } from "./LedgerView";
import { SavedAnalyses } from "./SavedAnalyses";
import { LayoutStudio } from "./LayoutStudio";
import { useDashboard } from "@/lib/dashboard-store";
import { Icon, type IconName } from "../icons";
import { EvidenceStatsPanel } from "@/components/evidence/EvidenceStatsPanel";

type TabId = "ledger" | "analyses" | "layouts";

interface TabItem {
  id: TabId;
  label: string;
  icon: IconName;
  kicker: string;
}

const TABS: TabItem[] = [
  { id: "ledger", label: "Verdict Ledger", icon: "list", kicker: "Live Tracking & Outcomes" },
  { id: "analyses", label: "Saved Analyses", icon: "bookmark", kicker: "AI & Engine Dossiers" },
  { id: "layouts", label: "Layout Studio", icon: "grid", kicker: "Workspace Presets" },
];

export function CollectionHub() {
  const [activeTab, setActiveTab] = useState<TabId>("ledger");
  const chartLayout = useDashboard((s) => s.chartLayout);

  const [savedAnalyses, setSavedAnalyses] = useState<"loading" | "available" | "empty" | "unavailable">("loading");
  const [ledgerStats, setLedgerStats] = useState<{ resolved: number; open: number; gateOpen: boolean } | null>(null);
  const [ledgerUnavailable, setLedgerUnavailable] = useState(false);
  const onCalibration = useCallback((data: { resolved: number; open: number; strong_gate: { open: boolean } } | null) => {
    setLedgerUnavailable(data === null);
    if (data) setLedgerStats({ resolved: data.resolved, open: data.open, gateOpen: data.strong_gate.open });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/ai/verdicts?limit=1", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Saved analyses unavailable");
        const { verdicts } = await response.json() as { verdicts: unknown[] };
        if (!controller.signal.aborted) setSavedAnalyses(verdicts.length > 0 ? "available" : "empty");
      })
      .catch(() => {
        if (!controller.signal.aborted) setSavedAnalyses("unavailable");
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="wrap collection-wrap">
      {/* Page Header */}
      <section className="page-intro">
        <div className="kicker">
          <Icon name="bookmark" />
          Intelligence Repository
        </div>
        <h1 id="page-title" className="page-title" data-build="title">
          <span data-sample>Your</span> <em data-sample>collection</em>
        </h1>
        <p>
          Tactical trading dossiers, forward paper ledger, performance calibration, and multi-chart workspace presets. Everything stays local on your machine.
        </p>
      </section>

      <EvidenceStatsPanel title="Collection evidence" />

      {/* Top HUD: Executive KPI Strip */}
      <section className="collection-hud" aria-label="Collection quick overview">
        <button
          type="button"
          className="hud-card"
          data-active={activeTab === "ledger"}
          onClick={() => setActiveTab("ledger")}
          title="Switch to Verdict Ledger"
        >
          <div className="hud-card-top">
            <span className="hud-card-title">Verdict Ledger</span>
            <Icon name="list" />
          </div>
          <div className="hud-card-value">
            {ledgerStats ? `${ledgerStats.resolved + ledgerStats.open}` : "—"}
          </div>
          <div className="hud-card-meta">
            {ledgerUnavailable ? "Ledger unavailable" : ledgerStats ? `${ledgerStats.resolved} resolved · ${ledgerStats.open} in-flight` : "Loading ledger…"}
          </div>
        </button>

        <button
          type="button"
          className="hud-card"
          data-active={activeTab === "analyses"}
          onClick={() => setActiveTab("analyses")}
          title="Switch to Saved Analyses"
        >
          <div className="hud-card-top">
            <span className="hud-card-title">Saved Analyses</span>
            <Icon name="bookmark" />
          </div>
          <div className="hud-card-value">{{ loading: "—", available: "Available", empty: "None", unavailable: "Unavailable" }[savedAnalyses]}</div>
          <div className="hud-card-meta">Archived dossiers & plans</div>
        </button>

        <button
          type="button"
          className="hud-card"
          data-active={activeTab === "ledger"}
          onClick={() => setActiveTab("ledger")}
          title="Inspect Gate Status in Ledger"
        >
          <div className="hud-card-top">
            <span className="hud-card-title">Confidence Gate</span>
            <Icon name="pulse" />
          </div>
          <div className="hud-card-value">
            <span className="badge" data-state={ledgerStats?.gateOpen ? "live" : "offline"}>
              {ledgerUnavailable ? "Unavailable" : !ledgerStats ? "Loading" : ledgerStats.gateOpen ? "Strong Unlocked" : "Strong Locked"}
            </span>
          </div>
          <div className="hud-card-meta">
            {ledgerStats?.gateOpen ? "Proven statistical edge" : "Rule calibration required"}
          </div>
        </button>

        <button
          type="button"
          className="hud-card"
          data-active={activeTab === "layouts"}
          onClick={() => setActiveTab("layouts")}
          title="Switch to Layout Studio"
        >
          <div className="hud-card-top">
            <span className="hud-card-title">Active Layout</span>
            <Icon name="grid" />
          </div>
          <div className="hud-card-value">{chartLayout} {chartLayout === 1 ? "Chart" : "Charts"}</div>
          <div className="hud-card-meta">
            {chartLayout === 1 ? "Single Focus" : chartLayout === 2 ? "Dual Split" : "Quad Matrix"}
          </div>
        </button>
      </section>

      {/* Segmented View Switcher */}
      <nav className="collection-nav" aria-label="Collection sections">
        <div className="collection-tabs-list" role="tablist">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={isActive}
                aria-controls={`panel-${tab.id}`}
                className="collection-tab-btn"
                data-active={isActive}
                onClick={() => setActiveTab(tab.id)}
              >
                <Icon name={tab.icon} />
                <span className="tab-text">
                  <span className="tab-label">{tab.label}</span>
                  <span className="tab-kicker">{tab.kicker}</span>
                </span>
                {tab.id === "layouts" ? (
                  <span className="tab-pill">{chartLayout}X</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Active Tab Panel */}
      <main className="collection-main" id={`panel-${activeTab}`} role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
        {activeTab === "ledger" ? (
          <LedgerView onCalibration={onCalibration} />
        ) : activeTab === "analyses" ? (
          <SavedAnalyses />
        ) : (
          <LayoutStudio />
        )}
      </main>
    </div>
  );
}
