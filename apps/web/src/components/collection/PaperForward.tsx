import { useEffect, useState } from "react";

interface Point {
  trade: number;
  paper: number;
  expected: number | null;
  low?: number | null;
  high?: number | null;
}

interface ForwardReport {
  resolved: number;
  open: number;
  mean_r: number | null;
  reference: { n: number; mean_r: number; mean_r_95: [number, number] } | null;
  references: { id: string; label: string }[];
  drift: { trade: number; mean_r: number; direction: "below" | "above" } | null;
  drift_min_trades: number;
  curve: Point[];
}

export function PaperForward({ refresh }: { refresh: unknown }) {
  const [reference, setReference] = useState("");
  const [data, setData] = useState<{ key: string; report: ForwardReport } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const query = reference ? `?replay_id=${encodeURIComponent(reference)}` : "";
        const response = await fetch(`/api/v1/evidence/stats/paper${query}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Paper test unavailable");
        const report = (await response.json()) as ForwardReport;
        if (!controller.signal.aborted) {
          setData({ key: reference, report });
          setError(false);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [reference, refresh]);

  const report = data?.key === reference ? data.report : null;
  const showOutcomes = report && report.resolved >= report.drift_min_trades;
  return (
    <section className="ai-block" aria-labelledby="paper-title">
      <h2 id="paper-title">Forward paper observations</h2>
      <p className="ai-sub">Tracks plans prospectively in a paper portfolio. Replay comparisons use the selected reference window.</p>
      <label>
        <span>Replay reference </span>
        <select value={reference} onChange={(event) => setReference(event.target.value)}>
          <option value="">All paper positions</option>
          {data?.report.references.map((ref) => <option key={ref.id} value={ref.id}>{ref.label}</option>)}
        </select>
      </label>
      {error ? <p role="status">Paper observations could not be loaded.</p> : null}
      {!error && !report ? <p role="status">Loading paper observations…</p> : null}
      {report ? (
        <>
          <p className="ai-sub">
            {report.resolved} resolved · {report.open} open
            {showOutcomes && report.mean_r !== null ? ` · ${report.mean_r.toFixed(3)}R recorded mean` : ""}.
          </p>
          {report.resolved === 0 && report.open === 0
            ? <p className="ai-empty">No paper positions are recorded for this selection.</p>
            : !showOutcomes && <p className="ai-sub">Performance summary available at {report.drift_min_trades} resolved paper positions.</p>}
          {showOutcomes && report.curve.length ? <PaperCurve points={report.curve} /> : null}
          {showOutcomes && report.drift ? (
            <p className="vd-flag" role="alert">
              Drift alert · Trade {report.drift.trade}: paper mean {report.drift.mean_r.toFixed(3)}R is {report.drift.direction} replay expectation.
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function PaperCurve({ points }: { points: Point[] }) {
  const values = points.flatMap((p) => [p.paper, p.expected ?? p.paper, p.low ?? p.paper, p.high ?? p.paper]);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const final = points[points.length - 1];
  const x = (trade: number) => 44 + (trade / Math.max(1, final?.trade ?? 0)) * 692;
  const y = (value: number) => 15 + ((hi - value) / Math.max(0.001, hi - lo)) * 162;
  const line = (key: "paper" | "expected" | "low" | "high") =>
    points.flatMap((p) => {
      const v = p[key];
      return v === null || v === undefined ? [] : [`${x(p.trade)},${y(v)}`];
    }).join(" ");
  return (
    <>
      <svg className="bt-chart" viewBox="0 0 760 205" role="img" aria-label={`Normalized paper equity ends at ${final?.paper.toFixed(3)} after ${final?.trade} trades`}>
        {[lo, hi].map((v, i) => (
          <g key={i}>
            <line x1="44" x2="736" y1={y(v)} y2={y(v)} className="bt-grid" />
            <text x="40" y={y(v) + 4} textAnchor="end" className="bt-axis">{v.toFixed(2)}</text>
          </g>
        ))}
        <polyline points={line("low")} className="bt-hold" opacity="0.4" fill="none" />
        <polyline points={line("high")} className="bt-hold" opacity="0.4" fill="none" />
        <polyline points={line("expected")} className="bt-hold" fill="none" />
        <polyline points={line("paper")} className="bt-strat" fill="none" />
        <text x="44" y="198" className="bt-axis">0 trades</text>
        <text x="736" y="198" textAnchor="end" className="bt-axis">{final?.trade} trades</text>
      </svg>
      <p className="ai-sub">Normalized paper equity curve.</p>
    </>
  );
}
