import { intervalLabel, MIN_PHASE12_SAMPLE, numberLabel, pctLabel, timeLabel, type Group, type Series } from "@/lib/phase12";

export function EquityChart({ values, label, unit = "R", baseline = 0 }: { values: number[]; label: string; unit?: string; baseline?: number }) {
  if (values.length < 2) return <p className="ai-sub">Equity series unrecorded.</p>;
  const low = Math.min(baseline, ...values);
  const high = Math.max(baseline, ...values);
  const span = Math.max(high - low, 0.01);
  const y = (value: number) => 118 - ((value - low) / span) * 100;
  const points = values.map((value, i) => `${46 + i / (values.length - 1) * 274},${y(value)}`).join(" ");
  return (
    <figure className="phase12-chart">
      <figcaption>{label}</figcaption>
      <svg viewBox="0 0 340 135" role="img" aria-label={`${label}, ending at ${values.at(-1)?.toFixed(2)}${unit}`}>
        <line x1="46" x2="320" y1={y(baseline)} y2={y(baseline)} stroke="var(--line)" />
        <text x="4" y="21" fill="currentColor" fontSize="10">{high.toFixed(unit === "R" ? 0 : 2)}{unit}</text>
        <text x="4" y="121" fill="currentColor" fontSize="10">{low.toFixed(unit === "R" ? 0 : 2)}{unit}</text>
        <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="1.6" />
      </svg>
    </figure>
  );
}

export function SeriesSummary({ series, minimum = MIN_PHASE12_SAMPLE, showEquity = true }: { series: Series; minimum?: number; showEquity?: boolean }) {
  if (series.resolved < minimum) return <p className="ai-sub">{series.resolved} of {minimum} resolved. Sample-based metrics await more outcomes.</p>;
  const histogram = Object.entries(series.r_histogram);
  const largest = Math.max(1, ...histogram.map(([, count]) => count));
  return (
    <>
      <dl className="phase12-measures">
        <div><dt>Mean net R</dt><dd>{numberLabel(series.mean_r)} <small>95% CI {intervalLabel(series.mean_r_95)}</small></dd></div>
        <div><dt>Win rate</dt><dd>{pctLabel(series.win_rate)} <small>Wilson 95% {intervalLabel(series.win_95, pctLabel)}</small></dd></div>
        <div><dt>Maximum drawdown</dt><dd>{numberLabel(series.drawdown_r)} R</dd></div>
        <div><dt>Per-trade Sharpe</dt><dd>{numberLabel(series.sharpe)} <small>95% CI {intervalLabel(series.sharpe_95)}</small></dd></div>
      </dl>
      <div className="phase12-visuals">
        {showEquity && <EquityChart values={series.equity_r} label="Cumulative net R" />}
        <figure className="phase12-chart">
          <figcaption>Distribution of net R</figcaption>
          <ul className="phase12-histogram">
            {histogram.map(([range, count]) => <li key={range}>
              <span>{range}</span><meter min={0} max={largest} value={count} aria-label={range} /><span>{count}</span>
            </li>)}
          </ul>
        </figure>
      </div>
    </>
  );
}

export function GroupTable({ groups, label }: { groups: Group[]; label: string }) {
  return (
    <div className="ai-table-wrap" tabIndex={0} role="region" aria-label={label}>
      <table className="ai-table">
        <thead><tr>{["Group", "n", "Observed UTC period", "Win rate (Wilson 95%)", "Mean net R (95% CI)", "Cost per trade"].map((key) => <th key={key} scope="col">{key}</th>)}</tr></thead>
        <tbody>{groups.map((group) => (
          <tr key={group.label}>
            <th scope="row">{group.label}</th><td>{group.n}</td><td>{timeLabel(group.first)} – {timeLabel(group.last)}</td>
            {group.n < MIN_PHASE12_SAMPLE ? (
              <td colSpan={3}>{group.n} of {MIN_PHASE12_SAMPLE} resolved</td>
            ) : (
              <>
                <td>{pctLabel(group.win_rate)} ({intervalLabel(group.win_ci, pctLabel)})</td>
                <td>{numberLabel(group.mean_r)} ({intervalLabel(group.mean_ci)})</td>
                <td>{group.mean_cost_r == null ? "Unrecorded" : `${numberLabel(group.mean_cost_r, 3)} R`}</td>
              </>
            )}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
