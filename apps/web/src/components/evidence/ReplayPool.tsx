"use client";

import { useState } from "react";
import { RiskValue, type DailyRisk } from "./WindowComparison";

type Pool = { markets: number; block_days: number; calendar_blocks: number; stress: Record<string, DailyRisk> };

export function ReplayPool() {
  const [timeframe, setTimeframe] = useState("4h");
  const [loaded, setLoaded] = useState<{ timeframe: string; pool?: Pool; message?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const current = loaded?.timeframe === timeframe ? loaded : null;
  return (
    <section className="evidence-panel" aria-label="Pooled replay evidence">
      <h2>Pooled replay evidence</h2>
      <p>Equal-weight daily R across market scopes. Crypto returns are correlated, including spot and perpetuals for the same asset. The raw trade count overstates the number of independent observations.</p>
      <label>Pool interval{" "}
        <select value={timeframe} onChange={(event) => setTimeframe(event.target.value)}>
          <option>4h</option><option>1d</option>
        </select>
      </label>{" "}
      <button className="button mini-btn" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          const response = await fetch(`/api/v1/evidence/stats/pool?timeframe=${timeframe}`, { cache: "no-store" });
          const value = await response.json();
          setLoaded(response.ok ? { timeframe, pool: value } : { timeframe, message: value.detail });
        } catch {
          setLoaded({ timeframe, message: "Pooled statistics could not be read. Retry after the API reconnects." });
        } finally {
          setBusy(false);
        }
      }}>Load pool</button>
      {current?.message ? <p role="status">{current.message}</p> : null}
      {current?.pool ? (
        <>
          <p>{current.pool.markets} markets. The bootstrap resamples the same {current.pool.block_days}-day blocks across all markets. The window contains {current.pool.calendar_blocks} non-overlapping blocks. Effective sample size is uncertain and may be smaller.</p>
          <div className="ai-table-wrap" role="region" aria-label="Pooled risk metrics" tabIndex={0}>
            <table className="ai-table">
              <thead><tr>{["Cost", "Trades", "Drawdown (R)", "Annualized volatility (R)", "Annualized Sharpe"].map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
              <tbody>{Object.entries(current.pool.stress).map(([cost, risk]) => (
                <tr key={cost}><th scope="row">{cost}</th><td>{risk.n}</td>
                  <td><RiskValue value={risk.drawdown} range={risk.drawdown_95} /></td>
                  <td><RiskValue value={risk.annualized_vol} range={risk.annualized_vol_95} /></td>
                  <td><RiskValue value={risk.sharpe} range={risk.sharpe_95} /></td></tr>
              ))}</tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
}
