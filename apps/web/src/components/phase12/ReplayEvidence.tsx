import { replayExplanation } from "@/lib/evidence-explainer";
import { intervalLabel, numberLabel, PHASE12_INTERVALS, rLabel, type Phase12Index, type Provenance as Receipt, type ReplayPoint, type ScopeSummary } from "@/lib/phase12";
import { Provenance } from "./Provenance";

export function ReplayMeaning({ index, selected }: { index: Phase12Index; selected?: Receipt }) {
  const entries = [
    { label: selected ? `${selected.symbol} · ${selected.timeframe}` : "Selected replay", receipt: selected, pool: index.pools[selected?.timeframe ?? ""] },
    ...PHASE12_INTERVALS.map((tf) => ({ label: `Pooled ${tf}`, receipt: index.pools[tf], pool: index.pools[tf] })),
  ];
  return (
    <section id="meaning" className="evidence-panel" aria-labelledby="meaning-title">
      <h2 id="meaning-title">What this means</h2>
      <p className="ai-sub">Exploratory, not tested. Pooled means weight each trade equally. The pooled interval resamples shared calendar blocks across markets. An asset counts as positive when any eligible scope for that asset at the given timeframe has positive mean net R.</p>
      <div className="phase12-meaning">{entries.map(({ label, receipt, pool }) => <article key={label}>
        <h3>{label}</h3>
        {receipt && <Provenance receipt={receipt} />}
        <p>{replayExplanation(receipt?.replay_metrics, pool)}</p>
      </article>)}</div>
    </section>
  );
}

export function ReplayHeatmap({ replays, minimum }: { replays: Receipt[]; minimum: number }) {
  const markets = [...new Set(replays.map((receipt) => receipt.symbol ?? ""))].filter(Boolean).sort();
  return (
    <section id="replay-heatmap" className="evidence-panel" aria-labelledby="heatmap-title">
      <h2 id="heatmap-title">Replay mean net R by market</h2>
      <p className="ai-sub">Exploratory, not tested. Colour shows the sign of mean net R. The cell also states whether the descriptive 95% interval excludes zero.</p>
      <div className="ai-table-wrap" role="region" tabIndex={0} aria-label="Replay heatmap">
        <table className="ai-table phase12-heatmap">
          <thead><tr><th scope="col">Market</th>{PHASE12_INTERVALS.map((tf) => <th scope="col" key={tf}>{tf}</th>)}</tr></thead>
          <tbody>{markets.map((market) => <tr key={market}><th scope="row">{market}</th>{PHASE12_INTERVALS.map((tf) => {
            const receipt = replays.find((entry) => entry.symbol === market && entry.timeframe === tf);
            const metrics = receipt?.replay_metrics;
            const value = metrics?.net_mean_r;
            const interval = metrics?.net_mean_ci;
            const sign = value == null || value === 0 ? "neutral" : value > 0 ? "positive" : "negative";
            return <td key={tf} data-sign={sign}>
              {receipt && metrics ? <><strong>{metrics.n < minimum ? `${metrics.n} of ${minimum} resolved` : rLabel(value, 3)}</strong>
                {metrics.n >= minimum && <small>{interval ? interval[0] > 0 || interval[1] < 0 ? "Excludes zero" : "Includes zero" : "Interval unrecorded"} · {intervalLabel(interval)}</small>}
                <Provenance receipt={receipt} compact />
              </> : "Awaiting replay summary"}
            </td>;
          })}</tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}

const regimeColors: Record<string, string> = { bull: "var(--up)", bear: "var(--down)", sideways: "var(--muted)" };
const axisDate = (time: number) => new Date(time).toISOString().slice(0, 10);

function DatedChart({ points, first, last, drawdown = false }: { points: ReplayPoint[]; first: number; last: number; drawdown?: boolean }) {
  const title = drawdown ? "After-cost drawdown" : "Cumulative gross and after-cost R";
  const left = 57, right = 586, top = 12, bottom = 132;
  const values = points.flatMap((point) => drawdown ? [point.drawdown] : [point.gross, point.net]);
  const floor = Math.min(0, ...values), ceiling = Math.max(0, ...values);
  const x = (ts: number) => left + (ts - first) / Math.max(1, last - first) * (right - left);
  const y = (v: number) => bottom - (v - floor) / Math.max(ceiling - floor, 0.001) * (bottom - top);
  const line = (key: "gross" | "net" | "drawdown") => points.map((point) => `${x(point.ts).toFixed(2)},${y(point[key]).toFixed(2)}`).join(" ");
  const segments: { start: number; end: number; regime: string }[] = [];
  if (!drawdown) points.forEach((point, i) => {
    const end = points[i + 1]?.ts ?? last;
    const previous = segments.at(-1);
    if (previous && previous.regime === point.regime) previous.end = end;
    else segments.push({ start: point.ts, end, regime: point.regime });
  });
  return <figure className="phase12-chart">
    <figcaption>{title}</figcaption>
    <svg viewBox="0 0 615 154" role="img" aria-label={title}>
      {segments.map(({ start, end, regime }, index) => regime in regimeColors && <rect key={index} x={x(start)} y={top}
        width={Math.max(0, x(end) - x(start))} height={bottom - top} fill={regimeColors[regime]} opacity=".28" />)}
      {[...new Set([ceiling, (ceiling + floor) / 2, floor])].map((value) => <g key={value}>
        <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="var(--line)" />
        <text x={left - 6} y={y(value) + 3} textAnchor="end" fill="currentColor" fontSize="10">{rLabel(value, 0)}</text>
      </g>)}
      {[first, (first + last) / 2, last].map((ts, i) => <text key={ts} x={x(ts)} y="149"
        textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} fill="currentColor" fontSize="10">{axisDate(ts)}</text>)}
      {!drawdown && <polyline points={line("gross")} fill="none" stroke="var(--accent)" strokeWidth="1.5" />}
      <polyline points={line(drawdown ? "drawdown" : "net")} fill="none" stroke="var(--accent)" strokeWidth="1.6" />
    </svg>
    {!drawdown && <p className="phase12-chart-key"><span style={{ color: "var(--accent)" }}>Gross</span><span style={{ color: "var(--accent-text)" }}>After cost</span>
      {Object.entries(regimeColors).map(([regime, color]) => <span key={regime}><i style={{ background: color }} />{regime}</span>)}</p>}
  </figure>;
}

function StressChart({ scope }: { scope: ScopeSummary }) {
  const series = Object.entries(scope.stress).filter(([, values]) => values.mean_r != null);
  if (!series.length) return null;
  const bounds = series.flatMap(([, value]) => [value.mean_r ?? 0, ...(value.mean_r_95 ?? [])]);
  const min = Math.min(0, ...bounds), max = Math.max(0, ...bounds);
  const x = (r: number) => 64 + ((r - min) / Math.max(0.001, max - min)) * 292;
  return <figure className="phase12-chart">
    <figcaption>Cost sensitivity · mean net R and 95% intervals</figcaption>
    <svg viewBox="0 0 378 136" role="img" aria-label="Mean net R at 1x, 2x and 3x costs">
      <line x1={x(0)} x2={x(0)} y1="12" y2="108" stroke="var(--line)" strokeDasharray="3 3" />
      {series.map(([label, value], i) => {
        const y = 26 + i * 33;
        return <g key={label}><title>{label} · {rLabel(value.mean_r)} · n={value.resolved} · 95% interval {intervalLabel(value.mean_r_95)}</title>
          <text x="10" y={y + 3} fill="currentColor" fontSize="12">{label}</text>
          {value.mean_r_95 && <line x1={x(value.mean_r_95[0])} x2={x(value.mean_r_95[1])}
            y1={y} y2={y} stroke="var(--accent)" strokeWidth="2" />}
          <circle cx={x(value.mean_r!)} cy={y} r="4" fill="currentColor" />
        </g>;
      })}
      {[...new Set([min, 0, max])].map((v) => <text key={v} x={x(v)} y="124" fill="currentColor" textAnchor="middle" fontSize="10">{numberLabel(v)} R</text>)}
    </svg>
  </figure>;
}

export function CostDrag({ scope, pools }: { scope: ScopeSummary; pools: Phase12Index["pools"] }) {
  const { dated_path: path, meta } = scope;
  if (!path?.length || meta.first == null || meta.last == null) return null;
  const summaries = [meta, ...PHASE12_INTERVALS.flatMap((tf) => pools[tf] ? [pools[tf]] : [])];
  return <section className="evidence-panel" aria-labelledby="cost-drag-title">
    <h2 id="cost-drag-title">Cost drag and drawdown</h2>
    <p className="ai-sub">Exploratory, not tested. Gross adds each stored round-trip cost back to net R. Shading follows the entry regime of the last trade resolved on the chart. Dates are UTC.</p>
    <div className="phase12-visuals">
      <DatedChart points={path} first={meta.first} last={meta.last} />
      <DatedChart points={path} first={meta.first} last={meta.last} drawdown />
      <StressChart scope={scope} />
    </div>
    <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Gross, cost and net replay means">
      <table className="ai-table">
        <thead><tr>{["Scope", "Gross mean", "Cost per trade", "Net mean (95% interval)"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{summaries.map((item) => {
          const metrics = item.replay_metrics;
          return <tr key={item.id}><th scope="row">{item.symbol ? `${item.symbol} · ${item.timeframe}` : item.id.replace("pool-", "Pooled ")}
            <Provenance receipt={item} compact /></th>
            <td>{rLabel(metrics?.gross_mean_r, 3)}</td><td>{rLabel(metrics?.cost_mean_r, 3)}</td>
            <td>{rLabel(metrics?.net_mean_r, 3)} ({intervalLabel(metrics?.net_mean_ci)})</td></tr>;
        })}</tbody>
      </table>
    </div>
    <p className="ai-sub">The archived replay costs omit perpetual funding. The risk calculator uses the same fee and slippage schedule.</p>
  </section>;
}
