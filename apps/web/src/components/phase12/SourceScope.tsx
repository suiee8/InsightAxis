"use client";

import { useEffect, useState } from "react";
import { MIN_PHASE12_SAMPLE, type PageOfTrades, type Provenance as Receipt } from "@/lib/phase12";
import { Provenance } from "./Provenance";
import { GroupTable, SeriesSummary } from "./Series";
import { TradeTable } from "./TradeTable";
import { phase12Json } from "./usePhase12";

const dimensions = { setup: "Setup", timeframe: "Timeframe", symbol: "Market", regime: "Entry regime", model: "Model" };

export function SourceScope({ receipt, initial = null }: { receipt: Receipt; initial?: PageOfTrades | null }) {
  const [scope, setScope] = useState(initial);
  const [error, setError] = useState("");
  const [dimension, setDimension] = useState<keyof typeof dimensions>("setup");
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
      <header><h2>{receipt.source === "Replayed" ? `${receipt.symbol} · ${receipt.timeframe} replay` : "Live paper observations"}</h2></header>
      <Provenance receipt={receipt} />
      {scope?.stress["1x"] ? <SeriesSummary series={scope.stress["1x"]} /> : <p role="status">{error || "Loading saved statistics…"}</p>}
      {scope && (scope.meta.n ?? 0) >= MIN_PHASE12_SAMPLE ? <>
        <details>
          <summary>Rule-confidence calibration</summary>
          <p className="ai-sub">Exploratory, not tested. Confidence describes the engine’s rules. The win interval is descriptive.</p>
          <GroupTable groups={scope.groups.confidence ?? []} label="Confidence calibration" />
          <ul className="phase12-histogram">
            {(scope.groups.confidence ?? []).filter((group) => group.win_rate !== undefined).map((group) => (
              <li key={group.label}><span>{group.label}</span><meter min={0} max={1} value={group.win_rate} aria-label={group.label} /><span>n={group.n}</span></li>
            ))}
          </ul>
        </details>
        <details>
          <summary>Outcome breakdowns</summary>
          <p className="ai-sub">Exploratory, not tested. The table applies to this saved population.</p>
          <label>Group by{" "}
            <select value={dimension} onChange={(event) => setDimension(event.target.value as keyof typeof dimensions)}>
              {Object.entries(dimensions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <GroupTable groups={scope.groups[dimension] ?? []} label="Exploratory outcome breakdown" />
        </details>
      </> : null}
      {scope ? <TradeTable key={receipt.id} scope={receipt.id} firstPage={scope} /> : null}
    </section>
  );
}
