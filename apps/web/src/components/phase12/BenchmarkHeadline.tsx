"use client";

import { PublishedBenchmarks } from "@/components/evidence/PublishedBenchmarks";
import { intervalLabel, numberLabel, pctLabel, timeLabel, type Benchmark } from "@/lib/phase12";
import { EquityChart } from "./Series";

const labels: Record<string, string> = {
  B0: "Buy and hold", B1: "Trend rules · exploratory leader", B2: "Pattern rules · exploratory leader",
  B3: "Engine", H6: "Trailing stop",
};

function Forest({ rows }: { rows: Benchmark[] }) {
  const eligible = rows.filter((row) => row.mean_r_95 && row.mean_r !== null);
  if (!eligible.length) return null;
  const min = Math.min(0, ...eligible.map((row) => row.mean_r_95?.[0] ?? 0));
  const max = Math.max(0, ...eligible.map((row) => row.mean_r_95?.[1] ?? 0));
  const x = (value: number) => 120 + (value - min) / Math.max(0.01, max - min) * 250;
  const axis = 36 * eligible.length;
  const height = axis + 42;
  const ticks = min === max ? [min] : Array.from({length:5},(_,i)=>min+(max-min)*i/4);
  return (
    <figure className="phase12-chart">
      <figcaption>Mean net R · 95% intervals</figcaption>
      <svg viewBox={`0 0 400 ${height}`} role="img" aria-label="Forest plot of recorded trade-level mean R confidence intervals">
        <line x1={x(0)} x2={x(0)} y1={0} y2={axis} stroke="var(--line)" strokeDasharray="4 4" />
        {eligible.map((row, i) => {
          const y = 20 + i * 36;
          return <g key={row.id}><title>{`${row.id} · mean ${numberLabel(row.mean_r)} · 95% CI ${intervalLabel(row.mean_r_95)} · n=${row.n}`}</title>
            <text x="4" y={y + 4} fill="currentColor" fontSize="11">{row.id}</text>
            <line x1={x(row.mean_r_95![0])} x2={x(row.mean_r_95![1])} y1={y} y2={y} stroke="var(--accent)" strokeWidth={2} />
            <circle cx={x(row.mean_r!)} cy={y} r={4} fill="var(--white)" />
          </g>;
        })}
        <line x1={x(min)} x2={x(max)} y1={axis} y2={axis} stroke="currentColor" />
        {ticks.map(v=><g key={v}><line x1={x(v)} x2={x(v)} y1={axis} y2={axis+5} stroke="currentColor" />
          <text x={x(v)} y={axis+18} textAnchor="middle" fill="currentColor" fontSize="11">{numberLabel(v)}</text></g>)}
        <text x={x((min+max)/2)} y={axis+34} textAnchor="middle" fill="currentColor" fontSize="11">Mean net return per trade (R)</text>
      </svg>
      <p className="ai-sub">B0 is a buy-and-hold portfolio with no per-trade interval.</p>
    </figure>
  );
}

export function BenchmarkHeadline({ benchmarks = [] }: { benchmarks?: Benchmark[] }) {
  const bestReturn = (family: "B1" | "B2") => benchmarks.filter((row) => row.id.startsWith(`${family}-`))
    .sort((a, b) => b.net_return - a.net_return)[0];
  const byId = (id: string) => benchmarks.find((row) => row.id === id);
  const rows = [byId("B0-1d"), bestReturn("B1"), bestReturn("B2"), byId("B3-1d"), byId("H6-1d")]
    .filter((row): row is Benchmark => Boolean(row));
  const period = rows[0];
  const curves = rows.filter((row) => row.equity.length >= 2);
  return (
    <section id="benchmarks" className="evidence-panel phase12-headline" aria-labelledby="phase12-headline">
      <h2 id="phase12-headline">Published benchmarks</h2>
      {period && <p className="ai-sub">Archived benchmark study · {timeLabel(period.first)} to {timeLabel(period.last)} (end exclusive).
        Portfolio risk uses {period.days} daily observations.{curves.length
          ? " Sharpe intervals use a descriptive seven-day block bootstrap."
          : " Equity curves and Sharpe intervals need the checksum-verified daily return snapshot."}</p>}
      <p className="ai-sub">The family leaders are exploratory rankings by archived return. The registered comparison uses the 4-hour EMA trend rule.</p>
      {rows.length ? <><p className="benchmark-scroll-hint">Scroll horizontally to compare every benchmark metric.</p>
      <div className="ai-table-wrap benchmark-table" tabIndex={0} role="region" aria-label="Selected archived benchmarks">
        <table className="ai-table">
          <thead><tr>{["Benchmark and fingerprint", "Trades", "Net return", "Max drawdown", "Annualized volatility", "Sharpe (95% CI)", "Mean net R (95% CI)"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{rows.map((row) => {
            return <tr key={row.id}>
              <th scope="row">{labels[row.id.split("-")[0] ?? ""] ?? row.id}<small className="phase12-cell-line">{row.id} · {row.fingerprint}</small></th>
              <td>{row.n}</td><td>{pctLabel(row.net_return)}<small className="phase12-cell-line">10 bp fee + 2 bp slippage per side</small></td>
              <td>{pctLabel(Math.abs(row.drawdown))}</td><td>{pctLabel(row.volatility)}</td>
              <td>{numberLabel(row.sharpe)}<small className="phase12-cell-line">95% CI {row.sharpe_95 ? intervalLabel(row.sharpe_95) : "not recorded"}</small></td>
              <td>{row.portfolio_markets ? `Portfolio of ${row.portfolio_markets} markets; no per-trade interval`
                : row.mean_r != null ? `${numberLabel(row.mean_r)} (${intervalLabel(row.mean_r_95)})` : `${row.n} of 30 resolved`}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
        <Forest rows={rows} />
        {curves.length > 0 && <div className="phase12-visuals" aria-label="Benchmark validation equity curves">
          {curves.map((row) => <EquityChart key={row.id} values={row.equity} label={`${row.id} cumulative equity`} unit="×" baseline={1} />)}
        </div>}
        <PublishedBenchmarks records={benchmarks} />
      </> : <p className="ai-sub">Waiting for the checksum-verified benchmark snapshot.</p>}
    </section>
  );
}
