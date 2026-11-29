"use client";

import { edgeStatus, type EdgeStatus } from "@/components/EdgeStatus";
import { CostLabel, outsideEvidenceBase, planCostR } from "@/components/phase12/TradeCells";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { Verdict } from "@insightaxis/agent";
import { useDashboard, watchKey } from "@/lib/dashboard-store";
import { Icon } from "../icons";
import { venueLabel } from "../dashboard/FeedBadge";

type SavedVerdict = Verdict & { edgeStatus?: EdgeStatus };

function analysisSource(verdict: SavedVerdict): string {
  if (verdict.source !== "model") return "Engine only";
  return verdict.provider ? `${verdict.provider.label} · ${verdict.provider.model}` : "Model details unrecorded";
}

const BIAS_LABEL: Record<Verdict["bias"], string> = {
  long: "Long",
  short: "Short",
  neutral: "Neutral",
  no_trade: "No trade",
};

export function SavedAnalyses() {
  const router = useRouter();
  const select = useDashboard((s) => s.select);
  const watchlist = useDashboard((s) => s.watchlist);

  const [rows, setRows] = useState<SavedVerdict[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [biasFilter, setBiasFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    fetch("/api/ai/verdicts?limit=50")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: { verdicts: SavedVerdict[] }) => {
        if (!stop) setRows(j.verdicts);
      })
      .catch((e: unknown) => {
        if (!stop) setError(e instanceof Error ? e.message : "Could not load.");
      });
    return () => {
      stop = true;
    };
  }, []);

  const filtered = useMemo(() => {
    if (!rows) return [];
    return rows.filter((v) => {
      const matchSearch =
        search === "" ||
        v.symbol.toLowerCase().includes(search.toLowerCase()) ||
        v.venue.toLowerCase().includes(search.toLowerCase()) ||
        (v.provider?.label ?? "").toLowerCase().includes(search.toLowerCase());
      const matchBias = biasFilter === "all" || v.bias === biasFilter;
      return matchSearch && matchBias;
    });
  }, [rows, search, biasFilter]);

  const copyHash = (hash: string, id: string) => {
    void navigator.clipboard.writeText(hash);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const openInDashboard = (v: SavedVerdict) => {
    const known = watchlist.find((w) => watchKey(w) === watchKey({ venue: v.venue, symbol: v.symbol }));
    if (known) {
      select(known);
    } else {
      select({
        venue: v.venue,
        symbol: v.symbol,
        name: v.symbol.split("/")[0] ?? v.symbol,
        assetClass: "crypto",
        marketType: "spot",
      });
    }
    router.push("/");
  };

  if (error) return <p className="vd-error">Could not load saved analyses ({error}).</p>;
  if (rows === null) return <p className="ai-sub loading-block">Loading saved analyses…</p>;

  if (rows.length === 0) {
    return (
      <div className="empty" data-build="panel">
        <Icon name="bookmark" />
        <h3>No saved analyses</h3>
        <p>Every time you press Analyze on the dashboard, the verdict and complete trade plan are archived here.</p>
        <Link className="button primary" href="/">
          <Icon name="grid" />
          Open dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="saved-analyses-section">
      <p className="ai-sub">The latest {rows.length} saved analyses. Confidence scores describe the analysis rules and do not measure a predicted win rate.</p>
      {/* Tactical Toolbar: Search, Bias Filters, View Mode */}
      <div className="collection-control-bar">
        <div className="collection-search-wrap">
          <Icon name="atlas" />
          <input
            type="search"
            placeholder="Search by symbol, venue or model…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="collection-search-input"
            aria-label="Filter saved analyses"
          />
          {search ? (
            <button
              type="button"
              className="collection-clear-btn"
              onClick={() => setSearch("")}
              aria-label="Clear search"
            >
              <Icon name="minus" />
            </button>
          ) : null}
        </div>

        <div className="collection-filter-group">
          <div className="filter-list" role="group" aria-label="Filter by directional bias">
            {["all", "long", "short", "neutral"].map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={biasFilter === b}
                onClick={() => setBiasFilter(b)}
              >
                {b === "all" ? "All Biases" : b === "long" ? "↑ Long" : b === "short" ? "↓ Short" : "— Neutral"}
              </button>
            ))}
          </div>

          <div className="filter-list" role="group" aria-label="View mode">
            <button
              type="button"
              aria-pressed={viewMode === "cards"}
              onClick={() => setViewMode("cards")}
              title="Dossier cards view"
            >
              <Icon name="grid" /> Cards
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "table"}
              onClick={() => setViewMode("table")}
              title="Dense matrix view"
            >
              <Icon name="list" /> Table
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty" data-build="panel">
          <Icon name="pulse" />
          <h3>No matching analyses found</h3>
          <p>No saved verdicts matched &ldquo;{search}&rdquo; with the current filter.</p>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setSearch("");
              setBiasFilter("all");
            }}
          >
            Reset filters
          </button>
        </div>
      ) : viewMode === "cards" ? (
        /* Tactical Dossier Card Grid */
        <div className="dossier-grid">
          {filtered.map((v) => {
            const plan = v.plan;
            const isCopied = copiedId === v.id;
            const modelLabel = analysisSource(v);

            return (
              <article key={v.id} className="dossier-card" data-bias={v.bias}>
                <header className="dossier-head">
                  <div className="dossier-market">
                    <span className="dossier-symbol">{v.symbol}</span>
                    <span className="dossier-venue">{venueLabel(v.venue)}</span>
                    <span className="dossier-tf">{v.timeframe.toUpperCase()}</span>
                  </div>
                  <time className="dossier-time" dateTime={new Date(v.createdAt).toISOString()}>
                    {new Date(v.createdAt).toLocaleDateString([], { month: "short", day: "numeric" })} ·{" "}
                    {new Date(v.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </time>
                </header>

                <div className="dossier-bias-strip">
                  <span className="dossier-bias-tag" data-bias={v.bias}>
                    {v.bias === "long" ? "↑ " : v.bias === "short" ? "↓ " : "— "}
                    {BIAS_LABEL[v.bias]}
                  </span>
                  <span className="dossier-conf">
                    {v.confidenceScore}/100 rule confidence ({v.confidence})
                  </span>
                  {edgeStatus(v.edgeStatus) === "Unvalidated" ? null : <span className="dossier-edge-tag">{edgeStatus(v.edgeStatus)}</span>}
                </div>

                <p className="dossier-summary">{v.summary}</p>
                {outsideEvidenceBase(v.timeframe) ? <p className="ai-sub">Not covered by the evidence base</p> : null}

                {/* Plan Highlights */}
                {plan ? (
                  <div className="dossier-plan-hud">
                    <div className="plan-hud-item">
                      <span className="hud-kicker">Entry Zone</span>
                      <span className="hud-val">{plan.entryZone[0].toFixed(2)} - {plan.entryZone[1].toFixed(2)}</span>
                    </div>
                    <div className="plan-hud-item">
                      <span className="hud-kicker">Stop</span>
                      <span className="hud-val">{plan.stop.toFixed(2)}</span>
                    </div>
                    {plan.targets[0] ? (
                      <div className="plan-hud-item">
                        <span className="hud-kicker">Target 1</span>
                        <span className="hud-val">{plan.targets[0].toFixed(2)} ({plan.rr[0]?.toFixed(2) ?? 0}R)</span>
                      </div>
                    ) : null}
                    <div className="plan-hud-item"><span className="hud-kicker">Declared costs</span>
                      <CostLabel cost={planCostR(plan.entry, plan.stop, plan.targets[0] ?? null)} estimated />
                    </div>
                  </div>
                ) : null}

                <footer className="dossier-foot">
                  <div className="dossier-author">
                    <Icon name="cube" />
                    <span>{modelLabel}</span>
                  </div>

                  <div className="dossier-actions">
                    <button
                      type="button"
                      className="dossier-hash-btn"
                      onClick={() => copyHash(v.packetHash, v.id)}
                      title="Copy full packet hash"
                    >
                      {isCopied ? "Copied" : `#${v.packetHash.slice(0, 8)}`}
                    </button>
                    <button
                      type="button"
                      className="button secondary mini-btn"
                      onClick={() => openInDashboard(v)}
                      title={`Open ${v.symbol} in dashboard chart`}
                    >
                      <Icon name="grid" />
                      View Chart
                    </button>
                  </div>
                </footer>
              </article>
            );
          })}
        </div>
      ) : (
        /* Dense Data Matrix View */
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Saved analyses table">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Market</th>
                <th scope="col">Verdict & Confidence</th>
                <th scope="col">Edge</th>
                <th scope="col">Written by</th>
                <th scope="col">Plan</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((v) => (
                <tr key={v.id}>
                  <td>{new Date(v.createdAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</td>
                  <th scope="row">
                    {v.symbol} · {venueLabel(v.venue)} · {v.timeframe.toUpperCase()}
                  </th>
                  <td>
                    <span className="inline-bias" data-bias={v.bias}>
                      {v.bias === "long" ? "↑ " : v.bias === "short" ? "↓ " : "— "}
                      {BIAS_LABEL[v.bias]}
                    </span>{" "}
                    ({v.confidenceScore}/100, {v.confidence})
                  </td>
                  <td>{edgeStatus(v.edgeStatus) === "Unvalidated" ? null : edgeStatus(v.edgeStatus)}</td>
                  <td>{analysisSource(v)}</td>
                  <td>
                    {v.plan ? (
                      <span className="table-plan-pill">
                        Entry: {v.plan.entry.toFixed(2)} | Stop: {v.plan.stop.toFixed(2)}
                      </span>
                    ) : (
                      "No plan"
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="button secondary mini-btn"
                      onClick={() => openInDashboard(v)}
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
