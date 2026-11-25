export interface RiskSimulation {
  available: boolean;
  trades: number;
  risk_pct: number;
  ruin_equity_fraction: number;
  basis: string;
  paths?: number;
  needed?: number;
  drawdown_percentiles?: Record<"50" | "95" | "99", number>;
  risk_of_ruin?: number;
}

const pct = (fraction: number) => `${(100 * fraction).toFixed(1)}%`;

export function RiskEstimate({ estimate }: { estimate?: RiskSimulation }) {
  if (!estimate) return null;
  const dd = estimate.drawdown_percentiles;
  return (
    <section aria-label="Monte Carlo risk estimate">
      <h4>Monte Carlo risk estimate</h4>
      {estimate.available && dd && estimate.risk_of_ruin !== undefined ? (
        <>
          <p className="ai-sub">
            {estimate.paths?.toLocaleString()} paths of {estimate.trades} resampled after-cost trades, sized at {estimate.risk_pct}% of equity per R ({estimate.basis}).
          </p>
          <dl className="bt-metrics">
            <dt>Drawdown percentiles (50th / 95th / 99th)</dt>
            <dd>{pct(dd["50"])} / {pct(dd["95"])} / {pct(dd["99"])}</dd>
            <dt>Estimated risk of equity falling to {pct(estimate.ruin_equity_fraction)} of its start</dt>
            <dd>{pct(estimate.risk_of_ruin)}</dd>
          </dl>
        </>
      ) : (
        <p className="ai-sub">Insufficient data ({estimate.trades} of {estimate.needed ?? 30} trades).</p>
      )}
    </section>
  );
}
