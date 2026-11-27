"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDashboard, watchKey, type WatchItem } from "@/lib/dashboard-store";
import { Icon } from "../icons";
import { venueLabel } from "../dashboard/FeedBadge";

interface LayoutOption {
  id: 1 | 2 | 4;
  title: string;
  tagline: string;
  description: string;
  tactic: string;
  slots: string[];
}

const LAYOUT_OPTIONS: LayoutOption[] = [
  {
    id: 1,
    title: "Single Chart Focus",
    tagline: "Precision deep-dive",
    description: "Maximum screen real estate dedicated to a single instrument. Ideal for detailed Elliott Wave analysis, drawing tools, and indicator verification.",
    tactic: "Tactic: Wave count invalidation & precise order execution",
    slots: ["Primary Chart"],
  },
  {
    id: 2,
    title: "Dual Timeframe Split",
    tagline: "Cross-timeframe confluence",
    description: "Two synchronized panels side-by-side. Track higher timeframe trend structure (e.g. 1D or 4H) on one chart while observing execution signals on the lower timeframe.",
    tactic: "Tactic: Macro context alignment + micro timing",
    slots: ["Macro Trend", "Execution"],
  },
  {
    id: 4,
    title: "Quad Market Matrix",
    tagline: "Multi-asset correlation",
    description: "Four charts in a balanced 2x2 matrix. Monitor simultaneous market leaders (e.g. BTC, ETH, SOL and traditional index) to spot liquidity sweeps and divergences.",
    tactic: "Tactic: Cross-market momentum & beta rotation",
    slots: ["Benchmark", "Market 2", "Market 3", "Market 4"],
  },
];

export function LayoutStudio() {
  const router = useRouter();
  const currentLayout = useDashboard((s) => s.chartLayout);
  const setLayout = useDashboard((s) => s.setChartLayout);
  const selected = useDashboard((s) => s.selected);
  const select = useDashboard((s) => s.select);
  const watchlist = useDashboard((s) => s.watchlist);

  const activateAndLaunch = (count: 1 | 2 | 4) => {
    setLayout(count);
    router.push("/");
  };

  const selectAndLaunch = (item: WatchItem) => {
    select(item);
    router.push("/");
  };

  return (
    <div className="layout-studio">
      <div className="layout-studio-intro">
        <p className="ai-sub">
          Configure your workspace layout and active market focus. Choose between single-chart precision, dual-timeframe confluence, or quad-market correlation matrix. Layout settings persist locally on your machine.
        </p>
      </div>

      <div className="layout-cards-grid">
        {LAYOUT_OPTIONS.map((opt) => {
          const isActive = currentLayout === opt.id;
          return (
            <div key={opt.id} className="layout-card" data-active={isActive}>
              <div className="layout-card-head">
                <div>
                  <div className="layout-card-tag">{opt.tagline}</div>
                  <h3 className="layout-card-title">{opt.title}</h3>
                </div>
                <span className="badge" data-state={isActive ? "live" : "offline"}>
                  {isActive ? "Active Layout" : `${opt.id} ${opt.id === 1 ? "Chart" : "Charts"}`}
                </span>
              </div>

              {/* Visual Miniature Schematic Diagram */}
              <div className="layout-mini-schematic" data-count={opt.id}>
                {opt.slots.map((name, idx) => (
                  <div key={idx} className="schematic-pane">
                    <span className="schematic-label">{name}</span>
                    <span className="schematic-symbol">
                      {idx === 0 ? selected.symbol : watchlist[idx]?.symbol ?? `Slot ${idx + 1}`}
                    </span>
                  </div>
                ))}
              </div>

              <p className="layout-card-desc">{opt.description}</p>
              <div className="layout-card-tactic">
                <Icon name="trend" />
                <span>{opt.tactic}</span>
              </div>

              <div className="layout-card-actions">
                <button
                  type="button"
                  className="button primary"
                  onClick={() => activateAndLaunch(opt.id)}
                >
                  <Icon name="grid" />
                  {isActive ? "Open in Dashboard" : "Set & Open"}
                </button>
                {!isActive ? (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => setLayout(opt.id)}
                  >
                    Set as active
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {/* Quick Launch Watchlist Hub */}
      <section className="layout-market-hub">
        <div className="section-heading">
          <div>
            <h3>Quick Launch Focus Market</h3>
            <p className="ai-sub">Jump straight to the dashboard with any watchlist instrument selected in your active layout.</p>
          </div>
          <Link href="/" className="button secondary">
            Dashboard
          </Link>
        </div>

        <div className="market-chips-grid">
          {watchlist.map((item) => {
            const isSel = watchKey(item) === watchKey(selected);
            return (
              <button
                key={watchKey(item)}
                type="button"
                className="market-chip"
                data-selected={isSel}
                onClick={() => selectAndLaunch(item)}
                title={`Launch ${item.symbol} in dashboard`}
              >
                <div className="chip-meta">
                  <span className="chip-symbol">{item.symbol}</span>
                  <span className="chip-venue">{venueLabel(item.venue)}</span>
                </div>
                <span className="chip-name">{item.name}</span>
                {isSel ? <span className="chip-active-dot" aria-label="Current market" /> : null}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
