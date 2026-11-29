import published from "@/app/evidence/phase10-validation.json";

const columns = ["Variant", "Trades", "Net return %", "Mean R (95% interval)", "Drawdown %", "Annualized volatility %", "Sharpe", "DSR N=21", "DSR N=42", "PBO family"];

export function PublishedBenchmarks() {
  return (
    <section id="benchmarks" className="evidence-panel" aria-labelledby="benchmarks-title">
      <h2 id="benchmarks-title">Published benchmarks</h2>
      <p>Phase 10 A1 validation ran from 17 May 2024 through 9 March 2025 UTC. This 297-day window was net bullish and contained no sustained bear period. All available mean-R confidence intervals included zero. R measures returns in units of initial trade risk.</p>
      <details id="published-benchmark-results">
        <summary>Phase 10 A1 results for 21 configurations</summary>
        <p className="ai-sub">Run <code>{published.run_id}</code>. Sharpe values are point estimates. Sharpe confidence intervals and exposure were unrecorded.</p>
        <div className="ai-table-wrap" role="region" aria-label="Published Phase 10 A1 validation results" tabIndex={0}>
          <table className="ai-table">
            <thead>
              <tr>{columns.map((label) => <th key={label} scope="col">{label}</th>)}</tr>
            </thead>
            <tbody>
              {published.validation.map((row) => (
                <tr key={row.fingerprint}>
                  <th scope="row" title={row.fingerprint}>{row.variant}</th><td>{row.trades}</td><td>{row.return_pct}</td>
                  <td>{row.mean_r ?? "Interval unavailable"}</td>
                  <td>{row.drawdown_pct}</td><td>{row.volatility_pct}</td><td>{row.sharpe}</td>
                  <td>{row.dsr_21}</td><td>{row.dsr_42}</td><td>{row.pbo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ai-sub">Published results SHA-256 <code>{published.result_sha256}</code></p>
      </details>
      <details>
        <summary>What the saved results leave open</summary>
        <ul>
          <li>The original raw ZIP collection and original strategy-run access log are incomplete. The recorded A1 rerun is the source for this table.</li>
          <li>Phase 11 stores whole-window B0 and B1 comparisons. Their saved summaries lack the detailed records needed for matching regime and early-window splits.</li>
          <li>B2 and B3 appear in Phase 10. Matching Phase 11 results for those references are unavailable.</li>
          <li>Pre-holdout matched comparisons provided no evidence of risk-adjusted outperformance over both B0 and B1 at any tested cost setting. Application replay omitted perpetual funding.</li>
        </ul>
        <p className="ai-sub">Study provenance and the registered criteria are in <code>docs/EVIDENCE.md</code> and <code>docs/EVIDENCE-PROTOCOL.md</code>.</p>
      </details>
    </section>
  );
}
