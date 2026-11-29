"use client";

import published from "@/app/evidence/phase10-validation.json";
import { intervalLabel, numberLabel, pctLabel, type Benchmark } from "@/lib/phase12";
import { EquityChart } from "./Series";

const bestReturn = (family: "B1" | "B2") =>
  published.validation.filter((row) => row.variant.startsWith(`${family}-`))
    .reduce((best, row) => Number(row.return_pct) > Number(best.return_pct) ? row : best).variant;
const bestB1 = bestReturn("B1");
const bestB2 = bestReturn("B2");
const focus = ["B0-1d", bestB1, bestB2, "B3-1d", "H6-1d"];
const labels: Record<string, string> = {
  "B0-1d": "B0 buy and hold", [bestB1]: "B1 highest validation return", [bestB2]: "B2 highest validation return",
  "B3-1d": "B3 engine", "H6-1d": "H6 trailing stop",
};

function Forest({ rows }: { rows: Benchmark[] }) {
  const eligible = rows.filter((row) => row.mean_r_95 && row.mean_r !== null);
  if (!eligible.length) return null;
  const min = Math.min(0, ...eligible.map((row) => row.mean_r_95?.[0] ?? 0));
  const max = Math.max(0, ...eligible.map((row) => row.mean_r_95?.[1] ?? 0));
  const x = (value: number) => 120 + (value - min) / Math.max(0.01, max - min) * 250;
  const height = 36 * eligible.length + 20;
  return (
    <figure className="phase12-chart">
      <figcaption>Mean net R · 95% intervals</figcaption>
      <svg viewBox={`0 0 400 ${height}`} role="img" aria-label="Forest plot of recorded trade-level mean R confidence intervals">
        <line x1={x(0)} x2={x(0)} y1={0} y2={height} stroke="var(--line)" strokeDasharray="4 4" />
        {eligible.map((row, i) => {
          const y = 20 + i * 36;
          return <g key={row.id}><title>{row.id} · mean {numberLabel(row.mean_r)} · 95% CI {intervalLabel(row.mean_r_95)} · n={row.n}</title>
            <text x="4" y={y + 4} fill="currentColor" fontSize="11">{row.id}</text>
            <line x1={x(row.mean_r_95![0])} x2={x(row.mean_r_95![1])} y1={y} y2={y} stroke="var(--accent)" strokeWidth={2} />
            <circle cx={x(row.mean_r!)} cy={y} r={4} fill="var(--white)" />
          </g>;
        })}
      </svg>
      <p className="ai-sub">B0 has fewer than 30 resolved trades. Its trade-level interval is unavailable.</p>
    </figure>
  );
}

export function BenchmarkHeadline({ benchmarks = [] }: { benchmarks?: Benchmark[] }) {
  const rows = focus.map((id) => benchmarks.find((row) => row.id === id)).filter((row): row is Benchmark => Boolean(row));
  return (
    <section className="evidence-panel phase12-headline" aria-labelledby="phase12-headline">
      <header><h2 id="phase12-headline">No configuration shows a validated edge</h2><span className="badge" data-state="offline">Holdout sealed</span></header>
      <p>The Phase 10 A1 validation results nominated no configuration. Benchmarks below describe the recorded evaluation window.</p>
      <p className="ai-sub">Benchmark · Phase 10 A1 · May 17, 2024 through March 9, 2025 UTC. Portfolio risk uses 297 daily observations. Sharpe intervals use a descriptive seven-day block bootstrap over saved daily returns.</p>
      <p className="ai-sub">B1 and B2 are ranked by recorded validation net return. This ranking is exploratory, not tested. The protocol comparator remains B1-EMA-4h.</p>
      <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Selected Phase 10 benchmarks">
        <table className="ai-table">
          <thead><tr>{["Benchmark and fingerprint", "Trades", "Net return", "Max drawdown", "Annualized volatility", "Sharpe (95% CI)", "Mean net R (95% CI)"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{focus.map((id) => {
            const original = published.validation.find((row) => row.variant === id)!;
            const row = rows.find((item) => item.id === id);
            return <tr key={id}>
              <th scope="row">{labels[id]}<small className="phase12-cell-line">{id} · {original.fingerprint}</small></th>
              <td>{original.trades}</td><td>{row ? pctLabel(row.net_return) : `${original.return_pct}%`}</td>
              <td>{row ? pctLabel(Math.abs(row.drawdown)) : `${original.drawdown_pct}%`}</td>
              <td>{row ? pctLabel(row.volatility) : `${original.volatility_pct}%`}</td>
              <td>{row ? numberLabel(row.sharpe) : original.sharpe}<small className="phase12-cell-line">95% CI {intervalLabel(row?.sharpe_95)}</small></td>
              <td>{original.trades < 30 ? `${original.trades} of 30 resolved` : row?.mean_r != null ? `${numberLabel(row.mean_r)} (${intervalLabel(row.mean_r_95)})` : original.mean_r ?? "Unrecorded"}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {rows.length ? <>
        <Forest rows={rows} />
        <div className="phase12-visuals" aria-label="Benchmark validation equity curves">
          {rows.map((row) => <EquityChart key={row.id} values={row.equity} label={`${row.id} cumulative equity`} unit="×" baseline={1} />)}
        </div>
      </> : <p className="ai-sub">Benchmark equity and Sharpe intervals are awaiting the checksum-verified daily return snapshot.</p>}
      <a className="button mini-btn" href="#published-benchmark-results" onClick={() => {
        const results = document.getElementById("published-benchmark-results");
        if (results instanceof HTMLDetailsElement) results.open = true;
      }}>All 21 registered configurations</a>
    </section>
  );
}
