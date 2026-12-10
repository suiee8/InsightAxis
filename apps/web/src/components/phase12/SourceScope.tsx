"use client";

import { useEffect, useState } from "react";
import { MIN_PHASE12_SAMPLE, type Group, type PageOfTrades, type Provenance as Receipt } from "@/lib/phase12";
import { Provenance } from "./Provenance";
import { GroupTable, SeriesSummary } from "./Series";
import { TradeTable } from "./TradeTable";
import { phase12Json } from "./usePhase12";

const dimensions = { setup: "Setup", timeframe: "Timeframe", asset: "Asset", regime: "Entry regime" };

export function SourceScope({ receipt, initial = null, combined }: { receipt: Receipt; initial?: PageOfTrades | null; combined?: Record<string, Group[]> }) {
  const [scope, setScope] = useState(initial);
  const [error, setError] = useState("");
  const [dimension, setDimension] = useState<keyof typeof dimensions>("setup");
  const across = combined && (dimension === "timeframe" || dimension === "asset");
  const calibration = scope?.groups[receipt.source === "Replayed" ? "band" : "confidence"] ?? [];
  useEffect(() => {
    if (initial?.meta.updated === receipt.updated && initial !== null) return;
    const controller = new AbortController();
    phase12Json<PageOfTrades>(`?scope=${encodeURIComponent(receipt.id)}`, controller.signal).then(
      (data) => { if (!controller.signal.aborted) { setScope(data); setError(""); } },
      (cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Scope unavailable."); },
    );
    return () => controller.abort();
  }, [initial, receipt.id, receipt.updated]);
  return (
    <section className="evidence-panel">
      <header><h2>{receipt.source === "Replayed" ? `${receipt.symbol} · ${receipt.timeframe} replay` : "Forward paper observations"}</h2></header>
      <Provenance receipt={receipt} />
      {scope?.stress["1x"] ? <SeriesSummary series={scope.stress["1x"]} /> : <p role="status">{error || "Loading saved statistics…"}</p>}
      {scope && <TradeTable key={receipt.id} scope={receipt.id} firstPage={scope} />}
      {scope && (scope.meta.n ?? 0) >= MIN_PHASE12_SAMPLE ? <>
        <details open={receipt.source === "Replayed"}>
          <summary>Rule-confidence calibration</summary>
          <p className="ai-sub">Exploratory, not tested. The bands group recorded rule-confidence scores. They are not estimated win probabilities.</p>
          <GroupTable groups={calibration} label="Confidence calibration" />
          <ul className="phase12-histogram">
            {calibration.filter((group) => group.win_rate !== undefined).map((group) => (
              <li key={group.label}><span>{group.label}</span><meter min={0} max={1} value={group.win_rate} aria-label={group.label} /><span>n={group.n}</span></li>
            ))}
          </ul>
        </details>
        <details open={receipt.source === "Replayed"}>
          <summary>Outcome breakdowns</summary>
          <p className="ai-sub">Exploratory, not tested. {across
            ? "These groups span all saved replay scopes. Spot and perpetual positions can overlap."
            : "These groups describe the selected saved population."}</p>
          <label>Group by{" "}
            <select value={dimension} onChange={(event) => setDimension(event.target.value as keyof typeof dimensions)}>
              {Object.entries(dimensions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <GroupTable groups={(across ? combined[dimension] : scope.groups[dimension]) ?? []} label="Exploratory outcome breakdown" />
        </details>
      </> : null}
    </section>
  );
}
