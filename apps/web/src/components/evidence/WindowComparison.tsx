"use client";

import { useState } from "react";

export type DailyRisk = {
  calendar_days: number;
  n: number;
  trades: number | null;
  exposure: number | null;
  drawdown: number | null;
  drawdown_95: [number, number] | null;
  annualized_vol: number | null;
  annualized_vol_95: [number, number] | null;
  sharpe: number | null;
  sharpe_95: [number, number] | null;
  delta_sharpe_95: [number, number] | null;
  delta_bps_per_day_95: [number, number] | null;
};

export type WindowStudy = {
  start_ms: number;
  end_ms: number;
  benchmark_code_commit: string;
  benchmark_source_sha256: string;
  comparisons: Record<string, Record<string, DailyRisk>>;
};

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const fixed = (n: number) => n.toFixed(2);
export const percent = (n: number) => `${(n * 100).toFixed(2)}%`;
export const band = (range: [number, number] | null, format = fixed) =>
  range ? `[${range.map(format).join(", ")}]` : "Unavailable";
export function RiskValue({ value, range, format = fixed }: {
  value: number | null; range: [number, number] | null; format?: (n: number) => string;
}) {
  return value === null ? <>Unavailable</> : <>{format(value)} <small>{band(range, format)}</small></>;
}

export function WindowComparison({ study }: { study: WindowStudy }) {
  const [cost, setCost] = useState("1x");
  const variants = study.comparisons[cost];
  if (!variants) return null;
  return (
    <details className="window-study">
      <summary>Matched-window B0 and B1 comparison</summary>
      <p className="ai-sub">{utcDay(study.start_ms)} to {utcDay(study.end_ms)} UTC, end exclusive. Annualized daily risk and 95% paired 7-day block intervals.</p>
      <label>Cost stress{" "}
        <select value={cost} onChange={(e) => setCost(e.target.value)}>
          {Object.keys(study.comparisons).map((key) => <option key={key}>{key}</option>)}
        </select>
      </label>
      <div className="ai-table-wrap" role="region" aria-label="Matched strategy comparison" tabIndex={0}>
        <table className="ai-table">
          <thead><tr>{["Strategy", "Trades", "Exposure", "Drawdown", "Volatility", "Sharpe", "Engine Δ Sharpe", "Engine Δ bp/day"].map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>{Object.entries(variants).map(([name, risk]) => (
            <tr key={name}><th scope="row">{name}</th><td>{risk.trades ?? "Unavailable"}</td><td>{risk.exposure === null ? "Unavailable" : percent(risk.exposure)}</td>
              <td><RiskValue value={risk.drawdown} range={risk.drawdown_95} format={percent} /></td>
              <td><RiskValue value={risk.annualized_vol} range={risk.annualized_vol_95} format={percent} /></td>
              <td><RiskValue value={risk.sharpe} range={risk.sharpe_95} /></td>
              <td>{name === "Engine" ? "Reference" : band(risk.delta_sharpe_95)}</td>
              <td>{name === "Engine" ? "Reference" : band(risk.delta_bps_per_day_95)}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <p className="ai-sub">Engine uses recorded ledger fills with one times entry notional and no perpetual funding. B0 uses the daily buy-and-hold rule. B1 uses the registered EMA rule for this interval. Benchmark risk uses {variants.Engine?.calendar_days} daily observations, including days when the strategy was flat.</p>
      <p className="ai-sub">Benchmark source <code>{study.benchmark_source_sha256}</code></p>
    </details>
  );
}
